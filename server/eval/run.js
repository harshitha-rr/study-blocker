// Scores the running server on real Wikipedia intros.
//   npm start            (one terminal)
//   node eval/run.js     (another)
const CASES = {
  "CPU scheduling algorithms": {
    relevant: ["Round-robin scheduling", "Scheduling (computing)", "Multilevel feedback queue",
      "Shortest job next", "Preemption (computing)", "Context switch", "Completely Fair Scheduler",
      "Process (computing)"],
    unrelated: ["Taylor Swift", "Super Bowl", "Pizza", "Minecraft", "The Office (American TV series)",
      "Bollywood", "Sneakers", "Paris"],
  },
  "World War II history": {
    relevant: ["Battle of Stalingrad", "Normandy landings", "Winston Churchill", "Pacific War",
      "Attack on Pearl Harbor", "Lend-Lease", "Yalta Conference", "Enigma machine"],
    unrelated: ["Python (programming language)", "Photosynthesis", "Basketball", "K-pop",
      "Sourdough", "Netflix", "Yoga", "Hash table"],
  },
};

// One request per 20 titles, so Wikipedia doesn't rate-limit us.
async function fetchIntros(titles) {
  const intros = {};
  for (let i = 0; i < titles.length; i += 20) {
    const batch = titles.slice(i, i + 20);
    const url = "https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1" +
      "&explaintext=1&exlimit=20&redirects=1&format=json" +
      `&titles=${encodeURIComponent(batch.join("|"))}`;
    const response = await fetch(url, { headers: { "User-Agent": "study-blocker-eval/0.1" } });
    if (!response.ok) throw new Error(`Wikipedia returned HTTP ${response.status}`);
    const { query } = await response.json();
    const pages = Object.fromEntries(Object.values(query.pages).map((p) => [p.title, p.extract]));
    const renamed = Object.fromEntries((query.redirects || []).map((r) => [r.from, r.to]));
    for (const title of batch) intros[title] = pages[renamed[title] || title];
  }
  return intros;
}

(async () => {
  let kept = 0, blocked = 0, relevantTotal = 0, unrelatedTotal = 0;
  const times = [];
  const intros = await fetchIntros(Object.values(CASES).flatMap((g) => [...g.relevant, ...g.unrelated]));
  for (const [topic, groups] of Object.entries(CASES)) {
    for (const [label, titles] of Object.entries(groups)) {
      for (const title of titles) {
        const text = (intros[title] || "").split(/\s+/).slice(0, 500).join(" ");
        if (!text) throw new Error(`no text for ${title}`);
        const start = Date.now();
        const verdict = await (await fetch("http://localhost:3111/check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ topic, title: `${title} - Wikipedia`, text,
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}` }),
        })).json();
        if (verdict.reason.startsWith("check failed")) throw new Error(`check failed for ${title}`);
        times.push(Date.now() - start);
        if (label === "relevant") { relevantTotal++; if (verdict.relevant) kept++; }
        else { unrelatedTotal++; if (!verdict.relevant) blocked++; }
        if (verdict.relevant !== (label === "relevant")) console.log(`WRONG  ${topic} / ${title}: ${verdict.reason}`);
      }
    }
  }
  times.sort((a, b) => a - b);
  console.log(`Study pages kept:       ${kept}/${relevantTotal}`);
  console.log(`Unrelated pages blocked: ${blocked}/${unrelatedTotal}`);
  console.log(`Median check time:      ${(times[times.length >> 1] / 1000).toFixed(1)}s`);
})();
