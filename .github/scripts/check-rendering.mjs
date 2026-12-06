// Crawls the built site (served locally, see the workflow) and checks that
// MathJax actually typeset any math, and that Rouge actually highlighted any
// tagged code fence. Both are things a broken CDN load, a bad _config.yml
// change, or a missing gem can silently turn off without failing the Jekyll
// build itself.
import { chromium } from "playwright";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4000";
const MATH_MARKERS = ["$$", "\\(", "\\["];
// A missing favicon (or similar) logs "Failed to load resource: ..." to the
// console - noise unrelated to MathJax/Rouge, not worth failing the check over.
const IGNORABLE_CONSOLE_ERROR = /^Failed to load resource:/;

function pathsFromSitemap(xml) {
  const paths = [];
  for (const m of xml.matchAll(/<loc>(.*?)<\/loc>/g)) {
    try {
      paths.push(new URL(m[1]).pathname);
    } catch {
      // not an absolute URL (site.url unset in _config.yml); treat as a path
      paths.push(m[1]);
    }
  }
  return paths;
}

function contentAfterHead(html) {
  // The MathJax config script in <head> (see _includes/head.html) literally
  // contains the math delimiter strings ("$$", "\\(", "\\["), so searching
  // the whole document would flag every page as a math page. Only what's
  // actually rendered in the body matters.
  const idx = html.indexOf("</head>");
  return idx === -1 ? html : html.slice(idx);
}

function hasHighlightedToken(html) {
  // Rouge emits class="language-xxx highlighter-rouge" for fences with a
  // language, and class="highlighter-rouge" for those without - match the
  // class as a token rather than requiring an exact attribute value.
  const blocks = [...html.matchAll(/<div class="[^"]*\bhighlighter-rouge\b[^"]*">[\s\S]*?<\/div>\s*<\/div>/g)];
  return blocks.some((b) => /<span class="/.test(b[0]));
}

async function main() {
  const failures = [];

  const sitemapRes = await fetch(`${BASE_URL}/sitemap.xml`);
  if (!sitemapRes.ok) {
    throw new Error(`couldn't fetch sitemap.xml (${sitemapRes.status}) - is the site built and served?`);
  }
  const paths = pathsFromSitemap(await sitemapRes.text());
  const pages = paths.filter((p) => p.endsWith(".html") || p.endsWith("/"));

  if (pages.length === 0) {
    throw new Error("sitemap.xml listed no pages to check");
  }

  let mathPageCount = 0;

  const browser = await chromium.launch();
  try {
    for (const path of pages) {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      page.on("console", (m) => {
        if (m.type() === "error" && !IGNORABLE_CONSOLE_ERROR.test(m.text())) errors.push(m.text());
      });

      await page.goto(`${BASE_URL}${path}`, { waitUntil: "domcontentloaded" });
      const body = contentAfterHead(await page.content());

      if (/highlighter-rouge/.test(body) && !hasHighlightedToken(body)) {
        failures.push(`${path}: has a highlighter-rouge block with no highlighted tokens inside - Rouge may be disabled`);
      }

      if (MATH_MARKERS.some((m) => body.includes(m))) {
        mathPageCount++;
        // `window.MathJax` exists as soon as the script starts executing, before
        // typesetting finishes, so polling for the global would race. Wait on
        // MathJax's own startup.promise, which resolves after the first
        // typeset pass actually completes.
        try {
          await page.waitForFunction(
            () => window.MathJax?.startup?.promise,
            { timeout: 10000 },
          );
          await page.evaluate(() => window.MathJax.startup.promise);
        } catch {
          errors.push("MathJax.startup.promise never appeared within 10s");
        }

        const mjxCount = await page.locator("mjx-container").count();
        if (mjxCount === 0) {
          failures.push(`${path}: page has math markers but no <mjx-container> was rendered - MathJax may have failed to load or run`);
        }
      }

      if (errors.length > 0) {
        failures.push(`${path}: console/page errors during load:\n  ${errors.join("\n  ")}`);
      }

      await page.close();
    }
  } finally {
    await browser.close();
  }

  if (mathPageCount === 0) {
    failures.push("no page contained any math markers ($$, \\(, \\[) - update this check if that's expected");
  }

  if (failures.length > 0) {
    console.error(`${failures.length} check(s) failed:\n`);
    for (const f of failures) console.error(`- ${f}`);
    process.exit(1);
  }

  console.log(`OK: checked ${pages.length} page(s), ${mathPageCount} with math.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
