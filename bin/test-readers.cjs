// Start the five candidate themes on consecutive preview ports in the order below.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const names = ['margin', 'trace', 'folio', 'exposure', 'grove'];
const port = Number(process.argv[2]);
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65531);

async function verify(browser, name, mobile) {
    const base = 'http://127.0.0.1:' + (port + names.indexOf(name));
    const page = await browser.newPage({viewport:mobile ? {width:390,height:844} : {width:1440,height:980},
        hasTouch:mobile, isMobile:mobile, locale:'zh-CN'});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let broken = false;
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== base) return route.abort();
        if (broken && url.pathname.endsWith('/writing-cover.svg')) return route.abort();
        return route.continue();
    });
    const goto = async path => {
        const res = await page.goto(base+path,{waitUntil:'networkidle'});
        assert.equal(res.status(),200);
        assert.ok((await res.text()).includes('/include/templates/template-'+name+'/'));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    };
    await goto('/');
    if (name === 'folio') {
        assert.equal(await page.locator('.work a').count(),3);
        assert.ok((await page.locator('.profile p').innerText()).length);
        assert.ok(await page.locator('.entries time').count()>=2);
    }
    if (name === 'grove') assert.ok(await page.locator('.topics a').count() > 1);
    await goto('/writing-on-my-own-site');
    if (name === 'margin') {
        const body = page.locator('.markdown-body');
        assert.ok((await body.boundingBox()).width <= (mobile ? 390 : 741));
        await body.evaluate(el => el.insertAdjacentHTML('beforeend',
            '<a href="#fn-1" id="fn-ref">1</a><ol class="footnotes"><li id="fn-1"><a href="#fn-ref">Back</a></li></ol>'));
        await page.locator('#fn-ref').click();
        assert.equal(await page.locator(':target').getAttribute('id'),'fn-1');
        assert.equal(await page.locator(':target').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(253, 240, 179)');
        await page.locator('#fn-1 a').click();
        assert.equal(await page.locator(':target').getAttribute('id'),'fn-ref');
    }
    if (name === 'trace') {
        const links = page.locator('.toc a');
        assert.ok(await links.count() > 1);
        for (const link of await links.all()) {
            await link.click();
            assert.equal(await page.locator(':target').innerText(),await link.innerText());
        }
        assert.equal(await links.first().getAttribute('href'),'#why');
        assert.ok(await page.locator('pre').first().evaluate(pre => {
            pre.textContent='a'.repeat(2048);
            return pre.scrollWidth>pre.clientWidth && document.documentElement.scrollWidth<=innerWidth+1;
        }));
        assert.ok(await page.locator('.neighbors a').count());
        await page.locator('input[type=search]').fill('ZrLog');
        await page.locator('form[role=search] button').click();
        await page.locator('.entries article').first().waitFor();
        assert.match(await page.locator('.entries').innerText(), /ZrLog/i);
    }
    if (name === 'exposure') {
        const gallery = page.locator('dialog');
        const cover = page.locator('button.view').first();
        assert.equal(await page.locator('button.view').count(),2);
        if (mobile) await cover.tap(); else await cover.click();
        await gallery.waitFor();
        assert.equal(await gallery.locator('span').innerText(),'1 / 2');
        if (mobile) await gallery.locator('img').evaluate(img => {
            const touch = x => new Touch({identifier:1,target:img,clientX:x,clientY:30});
            img.dispatchEvent(new TouchEvent('touchstart',{touches:[touch(240)]}));
            img.dispatchEvent(new TouchEvent('touchend',{changedTouches:[touch(30)]}));
        });
        else await page.keyboard.press('ArrowRight');
        assert.equal(await gallery.locator('span').innerText(),'2 / 2');
        await gallery.locator('img').evaluate(img=>img.decode());
        await gallery.locator('.next').click();
        assert.equal(await gallery.locator('span').innerText(),'1 / 2');
        await page.keyboard.press('Escape');
        await gallery.waitFor({state:'hidden'});
        broken = true;
        await goto('/writing-on-my-own-site');
        await page.locator('button.missing').first().click();
        await gallery.locator('.retry').waitFor();
        broken = false;
        await gallery.locator('.retry').click();
        await gallery.locator('img').evaluate(img=>img.decode());
        await page.locator('button.missing').waitFor({state:'detached'});
        assert.ok(await gallery.locator('img').getAttribute('alt') !== '图片暂不可用');
    }
    if (name === 'grove') assert.equal(await page.locator('[data-graph]').getAttribute('hidden'), '');
    assert.deepEqual(errors,[]);
    console.log(name, mobile?'mobile':'desktop','OK');
    await page.close();
}
(async()=>{
    const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome'});
    console.log(browser.version());
    try {
        for (const name of names) for (const mobile of [false,true]) await verify(browser,name,mobile);
    } finally { await browser.close(); }
})().catch(error=>{console.error(error); process.exitCode=1;});
