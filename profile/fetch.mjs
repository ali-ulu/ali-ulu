// Reads public GitHub data via GraphQL and writes profile/data/github.json.
// No GITHUB_TOKEN -> prints a message and exits 0 (render.mjs then uses sample data).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function gql(token, query, variables = {}) {
  const r = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  if (!r.ok) throw new Error(`GitHub API ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  if (j.errors) throw new Error('GraphQL: ' + JSON.stringify(j.errors).slice(0, 400));
  return j.data;
}

// Pure: raw API pieces -> the JSON the renderer reads. Exported for selftest.
export function shape({ login, user, perYear, repos }) {
  const weeks = user.contributionsCollection.contributionCalendar.weeks.map(w =>
    w.contributionDays.map(d => ({ date: d.date, count: d.contributionCount })));
  const langs = new Map();
  let stars = 0;
  for (const r of repos) {
    stars += r.stargazerCount;
    for (const e of r.languages.edges) langs.set(e.node.name, (langs.get(e.node.name) || 0) + e.size);
  }
  return {
    login,
    fetchedAt: new Date().toISOString(),
    calendar: { total: user.contributionsCollection.contributionCalendar.totalContributions, weeks },
    stats: {
      commits: perYear.reduce((a, b) => a + b, 0),
      prs: user.pullRequests.totalCount,
      issues: user.issues.totalCount,
      stars,
      repos: user.repositories.totalCount,
      followers: user.followers.totalCount,
    },
    languages: [...langs].map(([name, size]) => ({ name, size })).sort((a, b) => b.size - a.size),
  };
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    console.log('GITHUB_TOKEN not set: skipping fetch. Cards will use sample data.');
    return;
  }
  const { username: login } = JSON.parse(await fs.readFile(path.join(ROOT, 'profile/config.json'), 'utf8'));

  const user = (await gql(token, `query($login:String!){ user(login:$login){
      createdAt
      followers{totalCount}
      pullRequests{totalCount}
      issues{totalCount}
      repositories(ownerAffiliations:OWNER, privacy:PUBLIC){totalCount}
      contributionsCollection{ contributionCalendar{ totalContributions weeks{ contributionDays{ date contributionCount } } } }
    }}`, { login })).user;
  if (!user) throw new Error(`User "${login}" not found`);

  // Commits are only reported per 1-year window, so sum one window per year since signup.
  const now = new Date();
  const y0 = new Date(user.createdAt).getUTCFullYear();
  const years = [];
  for (let y = y0; y <= now.getUTCFullYear(); y++) years.push(y);
  const yq = years.map(y => {
    const to = y === now.getUTCFullYear() ? now.toISOString() : `${y}-12-31T23:59:59Z`;
    return `y${y}: contributionsCollection(from:"${y}-01-01T00:00:00Z", to:"${to}"){ totalCommitContributions }`;
  }).join('\n');
  const yd = (await gql(token, `query($login:String!){ user(login:$login){ ${yq} } }`, { login })).user;
  const perYear = years.map(y => yd[`y${y}`].totalCommitContributions);

  const repos = [];
  let cursor = null;
  for (let page = 0; page < 10; page++) {
    const d = (await gql(token, `query($login:String!,$c:String){ user(login:$login){
        repositories(first:100, after:$c, ownerAffiliations:OWNER, isFork:false, privacy:PUBLIC){
          pageInfo{hasNextPage endCursor}
          nodes{ stargazerCount languages(first:10, orderBy:{field:SIZE, direction:DESC}){ edges{ size node{ name } } } }
        } } }`, { login, c: cursor })).user.repositories;
    repos.push(...d.nodes);
    if (!d.pageInfo.hasNextPage) break;
    cursor = d.pageInfo.endCursor;
  }

  const out = shape({ login, user, perYear, repos });
  await fs.mkdir(path.join(ROOT, 'profile/data'), { recursive: true });
  await fs.writeFile(path.join(ROOT, 'profile/data/github.json'), JSON.stringify(out));
  console.log(`Saved profile/data/github.json (${out.calendar.total} contributions, ${out.stats.commits} commits, ${out.stats.repos} repos)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e.message); process.exit(1); });
}
