// Run against bin/theme preview target/template-preview-check --live --settings target/values.json --language en_US.
const { chromium } = require("playwright");
const { readFile, writeFile } = require("node:fs/promises");
const { resolve } = require("node:path");
const assert = require("node:assert/strict");

async function check() {
    const port = Number(process.argv[2] || 17422);
    const base = "http://127.0.0.1:" + port;
    const target = resolve(__dirname, "../target");
    const dir = resolve(target, "template-preview-check");
    const files = {
        settings: resolve(target, "values.json"),
        definition: resolve(dir, "setting/config-form.json"),
        language: resolve(dir, "language/i18n_en_US.properties"),
        metadata: resolve(dir, "template.properties")
    };
    const original = {};
    for (const [key, path] of Object.entries(files)) original[key] = await readFile(path, "utf8");
    assert.deepEqual(JSON.parse(original.settings), {introText: "First draft"});
    const browser = await chromium.launch({channel: process.env.CHROME_CHANNEL || "chrome"});
    const steps = [];
    try {
        const page = await browser.newPage({viewport: {width: 1280, height: 820}, locale: "en-US"});
        page.setDefaultTimeout(9000);
        await page.goto(base + "/attached/theme-live.html");
        const frame = page.frameLocator("iframe");
        const warning = page.locator("aside");
        const intro = text => frame.getByText(text, {exact: true}).first();
        const marker = async () => {
            const response = await page.request.get(base + "/attached/theme-revision.json?t=" + Date.now());
            const state = await response.json();
            assert.match(state.revision, /^[a-f0-9-]{36}$/);
            assert.ok(!("settings" in state));
            return state;
        };
        async function edit(key, value, valid, label) {
            const previous = (await marker()).revision;
            await writeFile(files[key], value);
            let state;
            for (let n = 0; n < 30; ++n) {
                await new Promise(resolve => setTimeout(resolve, 150));
                state = await marker();
                if (state.revision !== previous) break;
            }
            assert.notEqual(state.revision, previous, label);
            assert.equal(state.valid, valid, label);
            await warning.waitFor({state: valid ? "hidden" : "visible"});
            steps.push(label);
            console.error(label);
        }
        await intro("First draft").waitFor();
        await page.waitForFunction(() => document.title.startsWith("Theme Starter"));
        await edit("settings", '{"introText":', false, "incomplete JSON");
        await intro("First draft").waitFor();
        await edit("settings", '{"introText":"Second draft"}', true, "settings recovered");
        await intro("Second draft").waitFor();
        await edit("definition", "{}", false, "unknown key");
        await intro("Second draft").waitFor();
        await edit("definition", original.definition, true, "schema restored");
        await edit("language", original.language + "\nnavigation=My new links\n", true, "translation changed");
        await frame.locator('nav[aria-label="My new links"]').waitFor();
        await edit("language", original.language + "\nbroken=\\uXY11", false, "broken escape");
        await frame.locator('nav[aria-label="My new links"]').waitFor();
        await edit("language", original.language.replace(/^navigation=.*$/m, ""), true, "translation removed");
        await frame.locator('nav[aria-label="Navigation"]').waitFor();
        await edit("metadata", original.metadata.replace("Theme Starter", "Field notes"), true, "metadata changed");
        await page.waitForFunction(() => document.title.startsWith("Field notes"));
        await edit("settings", "{}", true, "settings cleared");
        await intro("Second draft").waitFor({state: "detached"});
        await frame.locator("main article").first().waitFor();
        await edit("settings", '{"introText":"Notes by the river"}', true, "settings reapplied");
        await intro("Notes by the river").waitFor();
        await page.screenshot({path: resolve(target, "live-config.png")});
        const report = {chrome: browser.version(), steps, title: await page.title(), lastText: await intro("Notes by the river").innerText()};
        await writeFile(resolve(target, "live-config.json"), JSON.stringify(report, null, 2) + "\n");
    } finally {
        for (const [key, path] of Object.entries(files)) await writeFile(path, original[key]);
        await browser.close();
    }
}
check().catch(error => {console.error(error); process.exitCode = 1;});
