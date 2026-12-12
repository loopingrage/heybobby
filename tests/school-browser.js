const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const source = fs.readFileSync(path.join(__dirname, '../pi/hud/school.js'), 'utf8');
    let checked = false;
    await page.route('**/*', route => {
      const request = route.request();
      if (request.url() === 'http://localhost:8080/') {
        return route.fulfill({contentType:'text/html', body:
          '<span id="hwCount"></span><div id="homeworkList"><div class="empty-state">Nothing due</div></div>'});
      }
      if (request.url() !== 'http://localhost:8080/api/school') return route.abort();
      if (request.postDataJSON().toggle === 'sample') checked = !checked;
      return route.fulfill({json: {updated:'Yesterday', stale:true, items:[
        {id:'sample',title:'Read <strong>chapter 4</strong>',subject:'English',due:'Tomorrow',done:checked}
      ]}});
    });
    await page.goto('http://localhost:8080/');
    await page.addScriptTag({content:source});
    await page.locator('.row-title').waitFor();
    assert.equal(await page.locator('.row-title').textContent(), 'Read <strong>chapter 4</strong>');
    assert.equal(await page.locator('strong').count(), 0);
    assert.equal(await page.locator('.empty-state').isVisible(), false);
    assert.equal(await page.locator('#hwCount').textContent(), '1 DUE');
    await page.click('.poke-check');
    await page.waitForSelector('.row-card.done');
    assert.equal(await page.locator('#hwCount').textContent(), '0 DUE');
    await page.evaluate(() => {
      document.getElementById('homeworkList').innerHTML = '<div class="row-card">Personal task</div>';
    });
    await page.waitForSelector('.row-card.done');
    assert.equal(await page.locator('.row-card').count(), 2);
    assert.equal(await page.locator('#hwCount').textContent(), '1 DUE');
    console.log('School display, escaping, local checks and personal homework coexistence passed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
