// Run after bin/theme preview, with Playwright on the Node search path.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const {resolve, join} = require("node:path");
const {mkdir, writeFile} = require("node:fs/promises");
const {createHash} = require("node:crypto");

async function capture() {
    const [port, id, output] = process.argv.slice(2);
    assert.ok(/^\d+$/.test(port) && +port >= 1024 && +port <= 65535);
    assert.match(id, /^template-[a-z0-9-]+$/);
    const base = "http://127.0.0.1:" + port;
    const folder = resolve(output);
    await mkdir(folder);
    const browser = await chromium.launch({channel: process.env.CHROME_CHANNEL || "chrome"});
    const report = {id, expectedRuntime: require("../preview/runtime.lock.json"),
        browser: browser.version(), playwright: require("playwright/package.json").version, pages: []};
    try {
        for (const mobile of [false, true]) {
            const viewport = mobile ? {width:390,height:844} : {width:1440,height:980};
            const context = await browser.newContext({viewport, isMobile:mobile, hasTouch:mobile,
                locale:"zh-CN", reducedMotion:"reduce", serviceWorkers:"block"});
            const errors = [];
            await context.route("**/*", route => {
                const url = new URL(route.request().url());
                return url.origin === base ? route.continue() : route.abort();
            });
            const page = await context.newPage();
            page.on("pageerror", e => errors.push(e.message));
            page.on("requestfailed", req => errors.push(new URL(req.url()).pathname));
            page.on("response", res => {
                if (res.status() >= 400) errors.push(res.status() + " " + new URL(res.url()).pathname);
            });
            for (const route of ["/", "/writing-on-my-own-site"]) {
                const response = await page.goto(base + route, {waitUntil:"networkidle"});
                assert.equal(response.status(), 200);
                assert.ok((await response.text()).includes("/include/templates/" + id + "/"), "Wrong theme");
                const facts = await page.evaluate(async () => {
                    await document.fonts.ready;
                    const images = Array.from(document.images).filter(image => {
                        const rect = image.getBoundingClientRect();
                        return image.getClientRects().length > 0 && rect.top < innerHeight && rect.bottom >= 0
                            && rect.left < innerWidth && rect.right >= 0;
                    });
                    await Promise.all(images.map(image => image.decode()));
                    return {language:document.documentElement.lang, images:images.length,
                        overflow:document.documentElement.scrollWidth - innerWidth,
                        characters:document.body.innerText.trim().length};
                });
                assert.ok(facts.overflow <= 1 && facts.characters > 30, JSON.stringify(facts));
                assert.deepEqual(errors, []);
                const file = (route === "/" ? "index" : "article") + "-" + viewport.width + ".png";
                const screenshot = await page.screenshot({path:join(folder,file), animations:"disabled"});
                report.pages.push({route,file,viewport,...facts,
                    sha256:createHash("sha256").update(screenshot).digest("hex")});
            }
            await context.close();
        }
        await writeFile(join(folder, "capture.json"), JSON.stringify(report,null,2) + "\n");
        console.log("Captured", report.pages.length, "screens in", folder);
    } finally {
        await browser.close();
    }
}
capture().catch(error => {console.error(error);process.exitCode = 1;});
