#!/usr/bin/env node
// Regenerates README.md from the public EveryNurseJob API.
// Node 24+, zero dependencies. Run: node scripts/update-readme.mjs
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const SITE = "https://everynursejob.com";
const FILTER = "job_type=internship_residency&profession=RN&new_grad=true";
const TOP_STATES = 10;
const PER_STATE = 25;
const DELAY_MS = 1500; // The API allows 60 requests a minute. This script sends 12 per run.
const README = fileURLToPath(new URL("../README.md", import.meta.url));
const UA = "2027-new-grad-nurse-residencies (+https://github.com/Udbhav8/2027-new-grad-nurse-residencies)";

const STATE_NAMES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas",
  KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts",
  MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico",
  NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota",
  TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
  WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path, { json = true, tries = 4 } = {}) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${SITE}${path}`, {
      headers: { "user-agent": UA, accept: json ? "application/json" : "text/html" },
    });
    if (res.ok) return json ? res.json() : res.text();
    if (attempt >= tries || (res.status !== 429 && res.status < 500)) {
      const body = await res.text().catch(() => "");
      throw new Error(`GET ${path} failed: ${res.status} ${body.slice(0, 200)}`);
    }
    const wait = Number(res.headers.get("retry-after")) * 1000 || 5000 * attempt;
    console.warn(`GET ${path} -> ${res.status}; retrying in ${wait} ms`);
    await sleep(wait);
  }
}

const cell = (v) => String(v ?? "").replace(/\s+/g, " ").replace(/\|/g, "\\|").trim() || "—";
const slugify = (s) => s.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
const titleCase = (s) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function employerOf(job) {
  return job.employer || job.facility?.name || job.place || "";
}

function locationOf(job) {
  if (job.facility?.city) return `${job.facility.city}, ${job.state}`;
  return job.location || job.state;
}

function payOf(pay) {
  if (!pay || (pay.min == null && pay.max == null)) return "";
  const period = { HOURLY: "/hr", YEARLY: "/yr", ANNUAL: "/yr", MONTHLY: "/mo", WEEKLY: "/wk" }[pay.period] ?? "";
  const fmt = (n) =>
    n >= 1000 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${Number(n).toFixed(2).replace(/\.00$/, "")}`;
  if (pay.min != null && pay.max != null && pay.min !== pay.max) return `${fmt(pay.min)}–${fmt(pay.max)}${period}`;
  return `${fmt(pay.min ?? pay.max)}${period}`;
}

async function main() {
  // On a cache miss the API can answer before its facets are ready, so retry a few times.
  let overview;
  for (let attempt = 1; attempt <= 4; attempt++) {
    overview = await get(`/api/jobs?${FILTER}&limit=1`);
    if (overview.facets?.state && Object.keys(overview.facets.state).length) break;
    console.warn(`State facets missing (attempt ${attempt}); retrying.`);
    await sleep(5000 * attempt);
  }
  const total = overview.total;
  const stateCounts = Object.entries(overview.facets?.state ?? {}).sort((a, b) => b[1] - a[1]);
  if (!total || stateCounts.length === 0) throw new Error("API returned no residencies. The README was not changed.");

  await sleep(DELAY_MS);
  const hub = await get("/nurse-residency-programs/", { json: false });
  const statePages = new Set([...hub.matchAll(/href="\/nurse-residency-programs\/([a-z-]+)\/"/g)].map((m) => m[1]));
  const stateLink = (st) => {
    const slug = slugify(STATE_NAMES[st] ?? st);
    return statePages.has(slug)
      ? `${SITE}/nurse-residency-programs/${slug}/`
      : `${SITE}/?job_type=internship_residency&state=${st}`;
  };

  const sections = [];
  let listed = 0;
  for (const [st, count] of stateCounts.slice(0, TOP_STATES)) {
    await sleep(DELAY_MS);
    const { jobs = [] } = await get(`/api/jobs?${FILTER}&state=${st}&limit=${PER_STATE}`);
    listed += jobs.length;
    const rows = jobs.map((j) => {
      const specialty = (j.tags?.specialties ?? []).map(titleCase).join(", ");
      return `| ${cell(employerOf(j))} | ${cell(j.title)} | ${cell(locationOf(j))} | ${cell(specialty)} | ${cell(payOf(j.pay))} | [Apply / Details](${SITE}${j.page}) |`;
    });
    const name = STATE_NAMES[st] ?? st;
    const more = count > jobs.length ? `\n\n[See all ${count} ${name} residencies →](${stateLink(st)})` : "";
    sections.push(
      `### [${name}](${stateLink(st)}) — ${count} open\n\n` +
        "| Employer | Role | Location | Specialty | Listed Pay | Apply / Details |\n" +
        "|---|---|---|---|---|---|\n" +
        rows.join("\n") +
        more,
    );
  }

  const otherStates = stateCounts
    .slice(TOP_STATES)
    .map(([st, n]) => `[${STATE_NAMES[st] ?? st}](${stateLink(st)}) (${n})`)
    .join(" · ");
  const today = new Date().toISOString().slice(0, 10);
  const totalText = total.toLocaleString("en-US");

  const md = `# 2026–2027 New Grad Nurse Residency & RN Fellowship Programs (US Direct-Employer Hospital Openings)

A live list of open **new graduate RN residency, nurse fellowship and transition-to-practice programs** at US hospitals. Every listing comes from the hospital's own careers site, not from staffing agencies or reposts. The list refreshes every day.

| Open residencies | States covered | Last updated |
|---|---|---|
| **${totalText}** | **${stateCounts.length}** | **${today}** |

> Data: [EveryNurseJob](${SITE}/), which indexes US nursing jobs from employers' own careers sites. This README shows the ${listed} newest openings in the top ${TOP_STATES} hiring states. Search all ${totalText} on the [EveryNurseJob nurse residency page](${SITE}/nurse-residency-programs/).

## Contents

- [Top hiring states](#top-hiring-states)
- [All other states](#all-other-states)
- [More free tools for new grad nurses](#more-free-tools-for-new-grad-nurses)
- [Use the data (API and MCP)](#use-the-data-api-and-mcp)
- [How this list updates](#how-this-list-updates)

## Top hiring states

${sections.join("\n\n")}

## All other states

${otherStates || "—"}

## More free tools for new grad nurses

- [Nurse residency programs by state](${SITE}/nurse-residency-programs/): every open new grad RN residency and fellowship.
- [Nursing student externships](${SITE}/nurse-externships/): paid externships and summer internships for nursing students.
- [Nurse interview practice](${SITE}/nurse-interview-practice/): practise common new grad and residency interview questions.
- [RN salary by state](${SITE}/rn-salary-by-state/): listed hourly RN pay from real postings, by state.

## Use the data (API and MCP)

- **Open API:** [${SITE}/api-docs/](${SITE}/api-docs/). No API key. Example: \`${SITE}/api/jobs?${FILTER}&state=TX\`
- **Remote MCP server:** \`${SITE}/mcp\`. Add it to Claude, ChatGPT, Cursor or any MCP client to search nursing jobs from chat. Setup: [Udbhav8/everynursejob-mcp](https://github.com/Udbhav8/everynursejob-mcp).

## How this list updates

A [GitHub Action](.github/workflows/refresh.yml) runs [\`scripts/update-readme.mjs\`](scripts/update-readme.mjs) every day at 13:00 UTC. The script reads the public EveryNurseJob API and rewrites this README. To run it yourself:

\`\`\`sh
node scripts/update-readme.mjs   # Node 24+, no dependencies
\`\`\`

Is a program closed, or is a hospital missing? [Open an issue](https://github.com/Udbhav8/2027-new-grad-nurse-residencies/issues).

## License

[MIT](LICENSE). Job data belongs to the listed employers and is indexed by EveryNurseJob.
`;

  const previous = await readFile(README, "utf8").catch(() => "");
  // Ignore the stats row so a day with no list change does not create a commit.
  const strip = (s) => s.replace(/^\| \*\*[\d,]+\*\* \| \*\*\d+\*\* \| \*\*\d{4}-\d{2}-\d{2}\*\* \|$/m, "");
  if (strip(previous) === strip(md)) {
    console.log("README unchanged.");
    return;
  }
  await writeFile(README, md);
  console.log(`README updated: ${total} residencies, ${stateCounts.length} states, ${listed} rows listed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
