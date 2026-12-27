import assert from 'node:assert/strict';

export async function waitForViewport(page) {
  await page.waitForFunction(() => {
    const summary = window.webcad?.api?.getState()?.summary;
    return summary?.kernelReady && !summary.busy;
  });
  if (process.env.WEBCAD_ACCEPTANCE_BUILD) {
    const buildId = await page.evaluate(() => window.webcad.api.info().buildId);
    assert.equal(buildId, process.env.WEBCAD_ACCEPTANCE_BUILD, 'Page API build mismatch');
    console.log('Page API build ' + buildId);
  }
}

// The panel's outer details can be zero-sized even while its controls are visible.
export async function togglePanel(page, kind = 'display') {
  const dismiss = page.locator('#viewport-panel-' + kind).locator('button.viewport-tool-dismiss');
  if (await dismiss.isVisible()) {
    await dismiss.click();
    await dismiss.waitFor({state: 'hidden'});
  } else {
    await page.locator('.file-menu > summary').click();
    await page.locator('[data-viewport-panel="' + kind + '"]').click();
    await dismiss.waitFor({state: 'visible'});
  }
}
