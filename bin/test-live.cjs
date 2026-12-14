// Start a generated starter in target/template-preview-check with --live --longform --language en_US.
const { chromium } = require("playwright");
const { readFile, writeFile } = require("node:fs/promises");
const { resolve } = require("node:path");
const assert = require("node:assert/strict");

async function test() {
    const port = Number(process.argv[2] || 17422);
    const origin = "http://127.0.0.1:" + port;
    const dir = resolve(__dirname, "../target/template-preview-check");
    const template = resolve(dir, "detail.ftl");
    const css = resolve(dir, "css/style.css");
    const original = await readFile(template, "utf8");
    const style = await readFile(css, "utf8");
    const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
    let changed = false;
    try {
        const page = await browser.newPage({viewport: {width: 1440, height: 980}});
        page.setDefaultTimeout(12000);
        await page.goto(origin + "/attached/theme-live.html");
        const frame = page.frameLocator("iframe");
        const revision = await page.request.get(origin + "/attached/theme-revision.json");
        assert.match((await revision.json()).revision, /^[0-9a-f-]{36}$/);
        await frame.locator('a[href*="writing-on-my-own-site"]').first().click();
        await frame.locator("#chapter-100").waitFor();
        const article = frame.locator("article").first();
        const length = (await article.innerText()).length;
        assert.ok(length > 100000);
        await frame.locator('[data-preview-comment="true"]').getByText(/我也更喜欢把长文/).waitFor();
        assert.match(await frame.locator("html").getAttribute("lang"), /^en/);
        await frame.locator("#chapter-2").scrollIntoViewIfNeeded();
        const scroll = () => article.evaluate(el => el.ownerDocument.defaultView.scrollY);
        const top = await scroll();
        assert.ok(top > 0);
        const marker = Date.now().toString();
        changed = true;
        await writeFile(template, original.replace("<article>", '<article id="changed-' + marker + '">'));
        await writeFile(css, style + "\narticle { --preview-revision: " + marker + "; }\n");
        await frame.locator("#changed-" + marker).waitFor();
        await page.waitForFunction(value => {
            const child = document.querySelector("iframe").contentWindow;
            const current = child.document.querySelector("article");
            return current && child.getComputedStyle(current).getPropertyValue("--preview-revision").trim() === value;
        }, marker, {timeout: 3500});
        await page.waitForLoadState("networkidle");
        const cssMarker = await article.evaluate(el =>
            el.ownerDocument.defaultView.getComputedStyle(el).getPropertyValue("--preview-revision").trim());
        assert.equal(cssMarker, marker);
        const restored = await scroll();
        assert.ok(Math.abs(restored - top) < 4, "scroll position");
        const checks = [];
        for (const viewport of [{width:1440,height:980},{width:390,height:844}]) {
            await page.setViewportSize(viewport);
            await frame.locator("#chapter-100").scrollIntoViewIfNeeded();
            const overflow = await article.evaluate(el => {
                const root = el.ownerDocument.documentElement;
                return root.scrollWidth - root.clientWidth;
            });
            assert.ok(overflow <= 1, "overflow: " + overflow);
            checks.push({...viewport, overflow});
            await page.screenshot({path: resolve(dir, "../live-" + viewport.width + ".png")});
        }
        const report = {chrome: browser.version(), length, checks, top, restored, ftl: true, css: true, comment: true};
        await writeFile(resolve(dir, "../live-longform.json"), JSON.stringify(report, null, 2) + "\n");
        console.log(browser.version(), "characters", length, "reload, styles and scroll verified");
    } finally {
        if (changed) {
            await writeFile(template, original);
            await writeFile(css, style);
        }
        await browser.close();
    }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
