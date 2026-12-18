import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {join} from 'node:path';

const browser = await chromium.launch({headless: true, args: ['--no-sandbox']});
const errors = [];
try {
  const context = await browser.newContext({
    viewport: {width: 390, height: 844},
    isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    acceptDownloads: true,
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto('http://127.0.0.1:8765/', {waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => document.querySelector('#rust-status')?.textContent === 'Rust稼働中', null, {timeout: 25000});
  // Rust module initialization precedes async Profile load. Wait for actual
  // validated editor / Board controls, not merely a loaded Wasm module.
  await page.waitForFunction(() =>
    document.querySelector('#layer-picker')?.value === 'layer.ja'
    && document.querySelector('#board-picker')?.value === 'board.ja.root'
    && !document.querySelector('#board-picker')?.disabled,
    null, {timeout: 25000});

  // Real end-user first view: immediately usable test, not long edit forms.
  assert.equal(await page.locator('#app').getAttribute('data-workspace'), 'test');
  assert.equal(await page.locator('#mode-test').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.inspector-pane').isVisible(), false);
  assert.equal(await page.locator('#layer-picker').isVisible(), false);
  assert.equal(await page.locator('#test-output').isVisible(), true);
  assert.ok((await page.locator('#try-instructions').innerText()).includes('タップ'));
  const firstViewport = await page.locator('#board').boundingBox();
  assert.ok(firstViewport.y < 560, 'test keyboard should be inside the first phone viewport');
  await page.locator('button.key[data-entry-id="kana.a"]').click();
  assert.equal((await page.locator('#test-output').innerText()).trim(), 'あ');
  await page.locator('.test-layer-choice[data-layer-id="layer.alpha"]').click();
  assert.equal(await page.locator('#board-picker').inputValue(), 'board.alpha.root');
  assert.equal(await page.locator('#board-preview-state').getAttribute('data-mode'), 'replay');
  await page.locator('button.key[data-entry-id="alpha.abc"]').click();
  assert.ok((await page.locator('#test-output').innerText()).trim().length > 1,
    'Rust replay from Latin Layer must add a dispatched text action');
  await page.locator('.test-layer-choice[data-layer-id="layer.numbers"]').click();
  assert.equal(await page.locator('#board-preview-state').getAttribute('data-mode'), 'replay');
  await page.locator('button.key[data-entry-id="num.1"]').click();
  assert.ok((await page.locator('#test-output').innerText()).includes('1'),
    'number Layer must be actually judged by Rust and append the number');
  await page.locator('#clear-test-output').click();
  assert.equal(await page.locator('#test-output').getAttribute('data-empty'), 'true');
  await page.locator('#mode-edit').click();
  assert.equal(await page.locator('#app').getAttribute('data-workspace'), 'edit');
  assert.equal(await page.locator('.inspector-pane').isVisible(), true);
  assert.equal(await page.locator('#layer-picker').isVisible(), true);
  await page.locator('#layer-picker').selectOption('layer.ja');
  assert.equal(await page.locator('#layer-picker').inputValue(), 'layer.ja');
  assert.equal(await page.locator('#board-picker').inputValue(), 'board.ja.root');
  await page.locator('#board-picker').selectOption('board.base.kana.a.flick');
  await page.waitForFunction(() => document.querySelector('#board-preview-state')?.dataset.mode === 'edit');
  const internal = page.locator('#board button.key').first();
  await internal.waitFor({state: 'visible'});
  await internal.click();
  const internalOriginal = (await internal.locator('.key-label').innerText()).trim();
  await page.locator('#entry-text').fill('内部Board編集確認');
  await page.locator('#apply-key-text').click();
  assert.equal((await page.locator('#board button.key').first().locator('.key-label').innerText()).trim(), '内部Board編集確認');
  assert.equal(await page.locator('#board-picker').inputValue(), 'board.base.kana.a.flick');
  await page.locator('#undo-edit').click();
  assert.equal((await page.locator('#board button.key').first().locator('.key-label').innerText()).trim(), internalOriginal);
  await page.locator('#redo-edit').click();
  assert.equal((await page.locator('#board button.key').first().locator('.key-label').innerText()).trim(), '内部Board編集確認');
  await page.locator('#undo-edit').click();
  // Internal Board selection is an edit-only preview, not a false Stage replay.
  assert.ok((await page.locator('#board-preview-state').innerText()).includes('編集専用'));
  await page.locator('#board-picker').selectOption('board.ja.root');
  await page.waitForFunction(() => document.querySelector('#board-preview-state')?.dataset.mode === 'replay');
  assert.equal(await page.locator('#board-picker').inputValue(), 'board.ja.root');

  const kana = page.locator('button.key[data-entry-id="kana.a"]');
  await kana.waitFor({state: 'visible'});
  const nativeGuides = kana.locator('.flick-guide');
  assert.ok(await nativeGuides.count() >= 4, 'Rust preview must expose immediate kana flick labels');
  const labels = await nativeGuides.allTextContents();
  assert.ok(labels.some(x => x.trim().length > 0));
  assert.ok((await kana.getAttribute('aria-label')).includes('フリック候補'));
  assert.ok((await page.locator('#save-info').innerText()).includes('未変更'));
  await kana.click();
  assert.ok((await page.locator('#gesture-result').innerText()).includes('Rust判定：'),
    'visible keyboard-adjacent feedback must report canonical Rust result on release');
  assert.equal(await page.locator('#trace-details').evaluate(el => el.open), false,
    'verbose trace stays collapsed by default rather than pushing keyboard feedback away');
  const feedbackNearBoard = await page.locator('#gesture-feedback').evaluate(el =>
    !!(el.compareDocumentPosition(document.querySelector('#board')) & Node.DOCUMENT_POSITION_PRECEDING));
  assert.ok(feedbackNearBoard, 'Rust result must immediately follow the keyboard, not be below editing forms');
  await kana.scrollIntoViewIfNeeded();
  const keyBox = await kana.boundingBox();
  const boardBeforePress = await page.locator('#board').boundingBox();
  await page.mouse.move(keyBox.x + keyBox.width / 2, keyBox.y + keyBox.height / 2);
  await page.mouse.down();
  assert.ok((await page.locator('#gesture-result').innerText()).includes('指を離した後'));
  assert.ok(Math.abs((await page.locator('#board').boundingBox()).y - boardBeforePress.y) <= 1,
    'opening flick hints must not shift the keyboard away from the pressed finger');
  assert.equal(await page.locator('#gesture-guides').evaluate(el => getComputedStyle(el).position), 'absolute',
    'duplicated text guide stays accessible without adding a layout row');
  assert.ok((await page.locator('#gesture-guides').innerText()).includes('い'),
    'Rust-projected left flick output must appear beside active keyboard');
  assert.ok(await page.locator('#gesture-guides .gesture-guide-item').count() >= 4);
  // The popup uses this key's exact Rust-projected cardinal guides, not a
  // hardcoded kana/English table or a JS directional hit engine.
  const popup = page.locator('#flick-popup');
  assert.equal(await popup.count(), 1);
  assert.equal(await popup.getAttribute('data-source-entry-id'), 'kana.a');
  assert.equal((await popup.locator('[data-direction="west"]').innerText()).trim(), 'い');
  assert.equal((await popup.locator('[data-direction="center"]').innerText()).trim(), 'あ');
  assert.equal(await popup.locator('.flick-popup-cell:not(.is-center):not(.is-empty)').count(), 4);
  assert.equal(await popup.locator('[data-direction="northWest"].is-empty').count(), 1,
    'unconfigured diagonal must not be presented as a runtime candidate');
  assert.equal(await popup.evaluate(el => getComputedStyle(el).pointerEvents), 'none',
    'overlay must never swallow pointer input intended for the key');
  const overlayBounds = await popup.evaluate(el => {
    const p = el.getBoundingClientRect(), b = document.querySelector('#board').getBoundingClientRect();
    return {left:p.left, right:p.right, boardLeft:b.left, boardRight:b.right};
  });
  assert.ok(overlayBounds.left >= overlayBounds.boardLeft - 2
    && overlayBounds.right <= overlayBounds.boardRight + 2,
    'popup must be fully within keyboard width even at an edge key');
  await page.screenshot({path: join(process.env.RUNNER_TEMP || '.', 'flick-popup-mobile-390.png')});
  await page.mouse.move(keyBox.x + keyBox.width / 2 + 48, keyBox.y + keyBox.height / 2, {steps: 4});
  assert.equal(await popup.count(), 1, 'visual guide remains visible during movement');
  await page.mouse.up();
  assert.equal(await popup.count(), 0, 'popup clears on release');
  assert.ok((await page.locator('#gesture-result').innerText()).includes('Rust判定：'));
  assert.ok((await page.locator('#trace-state').innerText()).includes('Committed'),
    'canonical Rust must still judge the actual flick');

  // Non-kana Layers use the SAME projected popup and now replay canonical
  // Rust sessions from their validated Layer root, not edit-only pretending.
  await page.locator('#layer-picker').selectOption('layer.alpha');
  assert.equal(await page.locator('#board-picker').inputValue(), 'board.alpha.root');
  assert.equal(await page.locator('#board-preview-state').getAttribute('data-mode'), 'replay');
  const latin = page.locator('button.key[data-entry-id="alpha.abc"]');
  await latin.scrollIntoViewIfNeeded();
  const latinBox = await latin.boundingBox();
  await page.mouse.move(latinBox.x + latinBox.width / 2, latinBox.y + latinBox.height / 2);
  await page.mouse.down();
  assert.equal(await popup.getAttribute('data-source-entry-id'), 'alpha.abc');
  assert.ok(await popup.locator('.flick-popup-cell:not(.is-center):not(.is-empty)').count() >= 1,
    'Latin hints also derive from the Rust preview');
  await page.mouse.up();
  assert.ok((await page.locator('#trace-state').innerText()).includes('Committed'),
    'Latin root must commit through canonical Rust rather than remain edit-only');
  assert.equal(await popup.count(), 0);
  await page.locator('#layer-picker').selectOption('layer.ja');
  await kana.click(); // Restore the original key selection for Stage authoring tests.

  // Cancellation must never leave a touch-blocking visual overlay behind.
  await kana.scrollIntoViewIfNeeded();
  const cancelBox = await kana.boundingBox();
  await page.mouse.move(cancelBox.x + cancelBox.width / 2, cancelBox.y + cancelBox.height / 2);
  await page.mouse.down();
  assert.equal(await popup.count(), 1);
  await kana.dispatchEvent('pointercancel', {pointerId: 1, isPrimary: true, bubbles: true});
  assert.equal(await popup.count(), 0);
  await page.mouse.up();

  // Dispatch actual browser touch input (not only a mouse with a mobile viewport).
  // The popup must survive the swipe and leave Rust as the sole release judge.
  await kana.scrollIntoViewIfNeeded();
  const touchBox = await kana.boundingBox();
  const tx = Math.round(touchBox.x + touchBox.width / 2);
  const ty = Math.round(touchBox.y + touchBox.height / 2);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{x: tx, y: ty, id: 0}]
  });
  assert.equal(await popup.count(), 1, 'real Chromium touchstart reveals key-anchored hint');
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove', touchPoints: [{x: tx - 48, y: ty, id: 0}]
  });
  assert.equal(await popup.count(), 1, 'real touchmove leaves the popup visible');
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
  assert.equal(await popup.count(), 0, 'real touchend clears popup');
  assert.ok((await page.locator('#trace-state').innerText()).includes('Committed'),
    'Rust must commit touch flick as well as mouse flick');
  await cdp.detach();
  await page.locator('#trace-details summary').click();
  assert.equal(await page.locator('#trace-details').evaluate(el => el.open), true);
  assert.ok((await page.locator('#trace-actions').innerText()).length > 1);
  await page.locator('#trace-details summary').click();
  const original = (await kana.locator('.key-label').innerText()).trim();
  assert.ok(original);
  // M3n Hold: the root Key creates ONE reachable input surface through Rust,
  // shows the authored destination, retains tap/flick, supports back/Undo/Redo.
  assert.equal(await page.locator('#hold-delay').inputValue(), '480');
  assert.equal(await page.locator('#hold-open').isEnabled(), true);
  assert.ok((await page.locator('#hold-open').innerText()).includes('作る'));
  await page.locator('#hold-delay').fill('49');
  await page.locator('#hold-open').click();
  assert.equal(await page.locator('#hold-feedback').getAttribute('data-result'), 'error');
  assert.ok((await page.locator('#hold-feedback').innerText()).includes('50〜5000'));
  assert.equal(await page.locator('#board-picker').inputValue(), 'board.ja.root');
  await page.locator('#hold-delay').fill('480');
  await page.locator('#hold-open').click();
  const holdBoard = await page.locator('#board-picker').inputValue();
  assert.match(holdBoard, /^board\.user\.hold\./);
  assert.equal(await page.locator('#board button.key').count(), 1,
    'new Hold Board must have center only and no phantom diagonal inputs');
  assert.ok(await page.locator('#hold-back').isVisible());
  assert.ok((await page.locator('#hold-guide').innerText()).includes('入力文字を設定'),
    'Hold destination must explain how to author real input');
  assert.equal(await page.locator('#hold-output-controls').isVisible(), true);
  await page.locator('#hold-insert-text').fill('長押し入力');
  await page.locator('#hold-apply-insert').click();
  assert.ok((await page.locator('#hold-insert-feedback').innerText()).includes('入力文字を設定しました'));
  assert.equal(await page.locator('#hold-insert-text').inputValue(), '長押し入力');
  assert.equal((await page.locator('#board button.key .key-label').innerText()).trim(), '長押し入力',
    'real inserted text must also become the visible label on an empty Hold center');
  await page.locator('#hold-back').click();
  assert.equal(await page.locator('#board-picker').inputValue(), 'board.ja.root');
  assert.equal((await page.locator('#selected-key').innerText()).trim(), original);
  assert.equal(await page.locator('#hold-output-controls').isVisible(), false,
    'real text editing must be available only on a Hold center');
  // The actual Rust board session must emit text only after Hold fires.
  await kana.scrollIntoViewIfNeeded();
  const heldBox = await kana.boundingBox();
  await page.mouse.move(heldBox.x + heldBox.width / 2, heldBox.y + heldBox.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  const heldTraceState = await page.locator('#trace-state').innerText();
  // Detailed Rust actions live inside a collapsed <details>: innerText()
  // returns empty for hidden descendants even though the underlying trace
  // contains the successful dispatch. Read its actual textContent instead.
  const heldTraceActions = await page.locator('#trace-actions').textContent();
  const heldOutcome = await page.locator('#gesture-result').innerText();
  assert.ok(heldTraceActions.includes('長押し入力'),
    'Rust must dispatch a real Hold center text.insert, not only draw a label'
    + '; trace-state=' + heldTraceState
    + '; actions=' + heldTraceActions
    + '; user-outcome=' + heldOutcome);
  assert.ok(heldOutcome.includes('長押し入力'),
    'the normal visible result must show the Rust-issued Hold output');

  // Verify the same canonical result through the actual user-first test mode,
  // not only through technical trace JSON in the editor.
  await page.locator('#mode-test').click();
  const testerKey = page.locator('button.key[data-entry-id="kana.a"]');
  await testerKey.scrollIntoViewIfNeeded();
  const testKeyBox = await testerKey.boundingBox();
  await page.mouse.move(testKeyBox.x + testKeyBox.width / 2,
    testKeyBox.y + testKeyBox.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  assert.ok((await page.locator('#test-output').innerText()).includes('長押し入力'),
    'test-first UI must display the actual Rust-dispatched Hold insertion');
  await page.locator('#mode-edit').click();
  assert.equal((await page.locator('#hold-open').innerText()).trim(), '長押しの入力面へ');
  await page.locator('#hold-open').click();
  assert.equal(await page.locator('#board-picker').inputValue(), holdBoard,
    'an existing Hold opens the same Board rather than allocating duplicates');
  await page.locator('#hold-back').click();
  await page.locator('#undo-edit').click();
  await page.locator('#undo-edit').click();
  assert.equal(await page.locator('#board-picker option[value="' + holdBoard + '"]').count(), 0);
  assert.ok((await page.locator('#hold-open').innerText()).includes('作る'));
  await page.locator('#redo-edit').click();
  await page.locator('#redo-edit').click();
  assert.equal(await page.locator('#board-picker option[value="' + holdBoard + '"]').count(), 1);
  await page.locator('#undo-edit').click();
  await page.locator('#undo-edit').click();
  assert.equal(await page.locator('#board-picker option[value="' + holdBoard + '"]').count(), 0);
  // A second ordinary Layer with conditional outputs uses the same Core command.
  await page.locator('#layer-picker').selectOption('layer.alpha');
  await page.locator('button.key[data-entry-id="alpha.abc"]').click();
  await page.locator('#hold-delay').fill('500');
  await page.locator('#hold-open').click();
  const latinHold = await page.locator('#board-picker').inputValue();
  assert.match(latinHold, /^board\.user\.hold\./);
  await page.locator('#hold-back').click();
  assert.equal(await page.locator('#board-picker').inputValue(), 'board.alpha.root');
  assert.equal(await page.locator('#hold-open').getAttribute('data-mode'), 'open');
  assert.equal(await page.locator('#hold-delay').inputValue(), '500');
  await page.locator('#undo-edit').click();
  assert.equal(await page.locator('#hold-open').getAttribute('data-mode'), 'create');
  await page.locator('#layer-picker').selectOption('layer.ja');
  await kana.click();
  console.log('M3n Web Hold kana/Latin create/open/center/back/error/Undo/Redo PASS');
  // M3l: the selected ordinary key exposes eight virtual directions without
  // creating phantom runtime entries, and nested Stages roundtrip through Rust.
  assert.equal(await page.locator('#stage-grid button[data-direction]').count(), 8);
  const stageNW = page.locator('#stage-grid button[data-direction="northWest"]');
  assert.ok((await stageNW.innerText()).includes('+ 続き'));
  const stageWest = page.locator('#stage-grid button[data-direction="west"]');
  assert.ok((await stageWest.innerText()).includes('い'), 'existing cardinal output remains visible');
  page.once('dialog', async dialog => {
    assert.ok(dialog.message().includes('左'));
    await dialog.dismiss();
  });
  await stageWest.click(); // No consent: the existing cardinal output is not replaced.
  assert.equal(await page.locator('#board-picker').inputValue(), 'board.ja.root');
  await stageNW.click();
  const stageOne = await page.locator('#board-picker').inputValue();
  assert.match(stageOne, /^board\.user\.stage\./);
  assert.ok(await page.locator('#stage-back').isVisible());
  assert.equal(await page.locator('#stage-grid button[data-direction]').count(), 8);
  await page.locator('#stage-grid button[data-direction="northEast"]').click();
  const stageTwo = await page.locator('#board-picker').inputValue();
  assert.match(stageTwo, /^board\.user\.stage\./);
  assert.notEqual(stageTwo, stageOne);
  await page.locator('#stage-back').click();
  assert.equal(await page.locator('#board-picker').inputValue(), stageOne);
  await page.locator('#stage-back').click();
  assert.equal(await page.locator('#board-picker').inputValue(), 'board.ja.root');
  assert.equal((await page.locator('#selected-key').innerText()).trim(), original);
  assert.ok((await page.locator('#stage-grid button[data-direction="northWest"]').innerText()).includes('続きへ'));
  await page.locator('#undo-edit').click();
  await page.locator('#undo-edit').click();
  assert.ok((await page.locator('#stage-grid button[data-direction="northWest"]').innerText()).includes('+ 続き'));
  assert.equal(await page.locator('#board-picker option[value="' + stageOne + '"]').count(), 0);
  assert.equal(await page.locator('#board-picker option[value="' + stageTwo + '"]').count(), 0);
  await page.locator('#redo-edit').click();
  await page.locator('#redo-edit').click();
  assert.equal(await page.locator('#board-picker option[value="' + stageTwo + '"]').count(), 1);
  await page.locator('#undo-edit').click();
  await page.locator('#undo-edit').click();
  assert.equal(await page.locator('#apply-key-text').isEnabled(), true);
  // M3f: the current authored default transition is shown without any JS
  // semantic editing. Only the canonical Rust command updates its meaning.
  const target = page.locator('#entry-transition-board');
  const lifetime = page.locator('#entry-transition-lifetime');
  assert.equal(await target.inputValue(), 'board.base.kana.a.flick');
  assert.equal(await lifetime.inputValue(), 'transient');
  const initialGuides = await kana.locator('.flick-guide').allTextContents();
  await target.selectOption('board.base.kana.ka.flick');
  await lifetime.selectOption('persistent');
  await page.locator('#apply-entry-transition').click();
  assert.ok((await page.locator('#entry-transition-feedback').innerText()).includes('遷移先を変更しました'));
  assert.equal(await target.inputValue(), 'board.base.kana.ka.flick');
  assert.equal(await lifetime.inputValue(), 'persistent');
  // An idempotent Rust edit must say "no change", not falsely imply a second commit.
  await page.locator('#apply-entry-transition').click();
  assert.ok((await page.locator('#entry-transition-feedback').innerText()).includes('変更されていません'));
  assert.ok((await page.locator('#save-info').innerText()).includes('未保存の編集'));
  const changedGuides = await kana.locator('.flick-guide').allTextContents();
  assert.notDeepStrictEqual(changedGuides, initialGuides, 'Rust preview guides must follow the selected transition');

  await page.locator('#undo-edit').click();
  assert.equal(await target.inputValue(), 'board.base.kana.a.flick');
  assert.equal(await lifetime.inputValue(), 'transient');
  assert.deepStrictEqual(await kana.locator('.flick-guide').allTextContents(), initialGuides);
  await page.locator('#redo-edit').click();
  assert.equal(await target.inputValue(), 'board.base.kana.ka.flick');
  assert.equal(await lifetime.inputValue(), 'persistent');

  await target.selectOption('');
  assert.equal(await lifetime.isDisabled(), true);
  await page.locator('#apply-entry-transition').click();
  assert.equal(await target.inputValue(), '');
  // Deliberately send an impossible Board ID through the UI; Rust must
  // reject the change atomically and preserve the actual source document.
  await target.evaluate(el => {
    const missing = document.createElement('option');
    missing.value = 'board.absent';
    missing.textContent = 'invalid fixture';
    el.append(missing);
    el.value = missing.value;
    el.dispatchEvent(new Event('change', {bubbles: true}));
  });
  await page.locator('#apply-entry-transition').click();
  await page.waitForFunction(() => document.querySelector('#entry-transition-feedback')?.textContent?.includes('遷移先を変更できません'));
  assert.equal(await page.locator('#entry-transition-feedback').getAttribute('data-result'), 'error');
  assert.equal(await target.inputValue(), 'board.absent',
    'Rust rejection must leave the attempted target intact for correction');
  await kana.click();
  assert.equal(await target.inputValue(), '', 'invalid target must not mutate the Profile');
  await page.locator('#undo-edit').click();
  await page.locator('#undo-edit').click();
  assert.equal(await target.inputValue(), 'board.base.kana.a.flick');
  assert.equal(await lifetime.inputValue(), 'transient');

  await page.locator('#entry-text').fill('共通Web編集');
  await page.locator('#apply-key-text').click();
  assert.ok((await page.locator('#entry-text-feedback').innerText()).includes('文字を変更しました'));
  assert.ok((await page.locator('#save-info').innerText()).includes('未保存の編集'));
  assert.equal((await page.locator('button.key[data-entry-id="kana.a"] .key-label').innerText()).trim(), '共通Web編集');
  assert.ok(await page.locator('button.key[data-entry-id="kana.a"] .flick-guide').count() >= 4,
    'editing default text must not discard Rust flick guides');
  assert.equal(await page.locator('#undo-edit').isEnabled(), true);

  await page.locator('#undo-edit').click();
  assert.equal(await page.locator('#entry-text-feedback').innerText(), '',
    'Undo must clear stale Key success feedback');
  assert.equal((await page.locator('button.key[data-entry-id="kana.a"] .key-label').innerText()).trim(), original);
  await page.locator('#redo-edit').click();
  assert.equal((await page.locator('button.key[data-entry-id="kana.a"] .key-label').innerText()).trim(), '共通Web編集');

  await page.locator('#profile-title').fill('Web動作確認');
  await page.locator('#rename-profile').click();
  assert.ok((await page.locator('#profile-name').innerText()).includes('Web動作確認'));

  // M3j: every Key shows a discoverable Macro surface before any Macro exists.
  assert.ok((await page.locator('#key-macro-assigned').innerText()).includes('割当なし'));
  assert.equal(await page.locator('#key-macro-picker').isDisabled(), true);
  assert.equal(await page.locator('#key-macro-open-editor').isVisible(), true);
  // M3h: real mobile Chromium/Wasm, Rust is the Macro ID/name/action owner.
  assert.equal(await page.locator('#macro-select option').count(), 0);
  await page.locator('#macro-create-sample').click();
  assert.equal(await page.locator('#macro-select option').count(), 1);
  assert.ok((await page.locator('#macro-selected-meta').innerText()).includes('アクション 1 件'));
  assert.ok(!(await page.locator('#macro-selected-meta').innerText()).includes('macro.user.'));
  assert.equal(await page.locator('#macro-advanced').evaluate(el => el.open), false);
  await page.locator('#macro-advanced summary').click();
  assert.ok((await page.locator('#macro-internal-id').innerText()).includes('macro.user.'));
  await page.locator('#macro-advanced summary').click();
  assert.ok((await page.locator('#macro-feedback').innerText()).includes('サンプルMacroを作成しました'));
  assert.equal(await page.locator('#macro-name').inputValue(), 'サンプル：あいさつ');
  assert.ok((await page.locator('#macro-actions option').first().innerText()).includes('こんにちは！'));
  await page.locator('#macro-action-text').fill('マクロの動作確認');
  await page.locator('#macro-edit-action').click();
  assert.ok((await page.locator('#macro-actions option').first().innerText()).includes('マクロの動作確認'));
  await page.locator('#macro-name').fill('共有マクロ');
  await page.locator('#macro-rename').click();
  assert.equal(await page.locator('#macro-name').inputValue(), '共有マクロ');
  await page.locator('#undo-edit').click();
  assert.equal(await page.locator('#macro-name').inputValue(), 'サンプル：あいさつ');
  await page.locator('#redo-edit').click();
  assert.equal(await page.locator('#macro-name').inputValue(), '共有マクロ');
  await page.locator('#macro-create-name').fill('  共有マクロ  ');
  await page.locator('#macro-create').click();
  assert.ok((await page.locator('#macro-feedback').innerText()).includes('マクロを作成できません'));
  assert.equal(await page.locator('#macro-feedback').getAttribute('data-result'), 'error');
  assert.equal(await page.locator('#macro-create-name').inputValue(), '  共有マクロ  ');
  // The failed Rust validation must not alter the Macro list or the typed input.
  assert.ok((await page.locator('#macro-feedback').boundingBox()).height > 0);
  assert.equal(await page.locator('#macro-select option').count(), 1, 'duplicate name must be rejected atomically');
  await page.locator('#macro-new-action').click();
  await page.locator('#macro-action-type').selectOption('noop');
  await page.locator('#macro-add-action').click();
  assert.ok((await page.locator('#macro-action-feedback').innerText()).includes('アクションを追加しました'));
  assert.equal(await page.locator('#macro-action-feedback').getAttribute('data-result'), 'success');
  assert.equal(await page.locator('#macro-actions option').count(), 2);
  assert.ok((await page.locator('#macro-actions option').last().innerText()).includes('何もしない'));
  console.log('M3h Macro create/rename/duplicate reject/action-edit/Undo/Redo via canonical Rust PASS');

  // M3j: attach a Macro *at the selected Key*, preserve existing Key context.
  const keyBindingList = page.locator('#key-macro-assigned');
  const keyBindingPicker = page.locator('#key-macro-picker');
  assert.ok((await keyBindingList.innerText()).includes('割当なし'));
  assert.equal(await page.locator('#key-macro-attach').isDisabled(), true);
  await keyBindingPicker.selectOption({label: '共有マクロ'});
  await page.locator('#key-macro-attach').click();
  assert.ok((await keyBindingList.innerText()).includes('共有マクロ'));
  assert.equal(await keyBindingList.locator('button').count(), 1);
  assert.ok((await page.locator('#key-macro-feedback').innerText()).includes('割り当てました'));
  assert.ok((await page.locator('#save-info').innerText()).includes('未保存の編集'));
  assert.ok((await page.locator('#selected-key').innerText()).length > 0);
  await page.locator('#undo-edit').click();
  assert.ok((await keyBindingList.innerText()).includes('割当なし'));
  await page.locator('#redo-edit').click();
  assert.ok((await keyBindingList.innerText()).includes('共有マクロ'));

  // Two independent Macro calls must coexist; one removal never deletes the other.
  await page.locator('#macro-create-name').fill('補助マクロ');
  await page.locator('#macro-create').click();
  await keyBindingPicker.selectOption({label: '補助マクロ'});
  await page.locator('#key-macro-attach').click();
  assert.equal(await keyBindingList.locator('button').count(), 2);

  // A deliberately injected duplicate reaches Rust as an unchanged/no-op command.
  const assignedId = await keyBindingList.locator('button').first().getAttribute('data-macro-id');
  await keyBindingPicker.evaluate((el, id) => {
    const option = document.createElement('option');
    option.value = id; option.textContent = 'duplicate fixture';
    el.append(option); el.value = id;
    el.dispatchEvent(new Event('change', {bubbles: true}));
  }, assignedId);
  await page.locator('#key-macro-attach').click();
  assert.ok((await page.locator('#key-macro-feedback').innerText()).includes('既に割り当て済み'));
  assert.equal(await keyBindingList.locator('button').count(), 2);

  // Rust must reject a missing Macro without losing selected Key/input or actions.
  await keyBindingPicker.evaluate(el => {
    const option = document.createElement('option');
    option.value = 'macro.missing'; option.textContent = 'invalid fixture';
    el.append(option); el.value = option.value;
    el.dispatchEvent(new Event('change', {bubbles: true}));
  });
  await page.locator('#key-macro-attach').click();
  assert.ok((await page.locator('#key-macro-feedback').innerText()).includes('割当失敗'));
  assert.equal(await keyBindingPicker.inputValue(), 'macro.missing');
  assert.equal(await keyBindingList.locator('button').count(), 2);
  assert.equal(await page.locator('#selected-key').isVisible(), true);

  await keyBindingList.locator('button').first().click();
  assert.equal(await keyBindingList.locator('button').count(), 1);
  await page.locator('#undo-edit').click();
  assert.equal(await keyBindingList.locator('button').count(), 2);
  await page.locator('#redo-edit').click();
  assert.equal(await keyBindingList.locator('button').count(), 1);
  assert.ok((await page.locator('#key-macro-guide').innerText()).includes('実キーボードでの実行は未確認'));
  await page.locator('#save-local').click();
  // IndexedDB writeDraft is asynchronous; a reload before durable completion
  // tests a race, not a persisted Macro roundtrip.
  await page.waitForFunction(() =>
    document.querySelector('#save-info')?.textContent?.includes('ブラウザに保存済'));
  await page.reload({waitUntil: 'domcontentloaded'});
  await page.locator('button.key[data-entry-id="kana.a"]').waitFor();
  assert.equal(await page.locator('#app').getAttribute('data-workspace'), 'test',
    'relaunch defaults to simple verification, not editing');
  await page.locator('#mode-edit').click();
  await page.locator('button.key[data-entry-id="kana.a"]').click();
  assert.equal(await page.locator('#key-macro-assigned button').count(), 1);
  assert.ok((await page.locator('#save-info').innerText()).includes('ブラウザに保存済'));
  // Narrow-screen + keyboard-accessible controls: no offscreen Key Macro editor.
  await page.setViewportSize({width: 320, height: 844});
  const visibleFeedbackWidth = await page.locator('#gesture-feedback').evaluate(el => ({
    actual: el.getBoundingClientRect().width,
    viewport: window.innerWidth
  }));
  assert.ok(visibleFeedbackWidth.actual <= visibleFeedbackWidth.viewport,
    'gesture feedback must fit the 320px mobile viewport without horizontal overflow');
  await page.locator('button.key[data-entry-id="kana.a"]').scrollIntoViewIfNeeded();
  const narrowKey = page.locator('button.key[data-entry-id="kana.a"]');
  const narrowKeyBox = await narrowKey.boundingBox();
  await page.mouse.move(narrowKeyBox.x + narrowKeyBox.width / 2, narrowKeyBox.y + narrowKeyBox.height / 2);
  await page.mouse.down();
  const narrowPopupBounds = await page.locator('#flick-popup').evaluate(el => {
    const p = el.getBoundingClientRect(), b = document.querySelector('#board').getBoundingClientRect();
    return {left:p.left, right:p.right, boardLeft:b.left, boardRight:b.right, viewport:innerWidth};
  });
  assert.ok(narrowPopupBounds.left >= narrowPopupBounds.boardLeft - 2
    && narrowPopupBounds.right <= narrowPopupBounds.boardRight + 2
    && narrowPopupBounds.right <= narrowPopupBounds.viewport,
    'on-key Rust hint popup must fit 320px without offscreen overflow');
  await page.screenshot({path: join(process.env.RUNNER_TEMP || '.', 'flick-popup-mobile-320.png')});
  await page.mouse.up();
  assert.equal(await page.locator('#flick-popup').count(), 0);
  const keyMacroBounds = await page.locator('.key-macro-editor').evaluate(el => ({
    width: el.getBoundingClientRect().width, screen: window.innerWidth
  }));
  assert.ok(keyMacroBounds.width <= keyMacroBounds.screen,
    'Key-local Macro editor must fit 320px screens');
  await page.locator('#key-macro-picker').focus();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'key-macro-picker');
  await page.setViewportSize({width: 390, height: 844});
  console.log('M3j Key Macro attach/multiple/no-op/invalid/Undo/Redo/save-reload and 320px focus PASS');


  await page.locator('#save-local').click();
  await page.waitForFunction(() => document.querySelector('#save-info')?.textContent?.includes('ブラウザに保存済'));
  assert.ok((await page.locator('#save-info').innerText()).includes('未反映'));

  await page.reload({waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => document.querySelector('#rust-status')?.textContent === 'Rust稼働中', null, {timeout: 25000});
  await page.locator('button.key[data-entry-id="kana.a"]').waitFor();
  await page.locator('#mode-edit').click();
  assert.equal((await page.locator('button.key[data-entry-id="kana.a"] .key-label').innerText()).trim(), '共通Web編集');
  assert.ok((await page.locator('#profile-name').innerText()).includes('Web動作確認'));
  assert.equal(await page.locator('#macro-name').inputValue(), '共有マクロ');
  assert.equal(await page.locator('#macro-actions option').count(), 2);
  assert.ok((await page.locator('#save-info').innerText()).includes('ブラウザに保存済'));

  await page.locator('button.key[data-entry-id="kana.a"]').click();
  await page.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('Rust判定を実行'));
  assert.ok((await page.locator('#trace-state').innerText()).includes('Committed'));

  await page.locator('#profile-file').setInputFiles({
    name: 'invalid.json', mimeType: 'application/json',
    buffer: Buffer.from('{', 'utf8'),
  });
  await page.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('Profileが無効'));
  assert.equal((await page.locator('button.key[data-entry-id="kana.a"] .key-label').innerText()).trim(), '共通Web編集');

  // A different locally imported Profile must also restore on restart.
  // This catches boot paths which unconditionally reopen only builtin.ja.product.
  const custom = await page.evaluate(async () => (await (await fetch('./default-ja.json')).json()));
  custom.id = 'user.web.persisted';
  custom.name = '外部Profile復元テスト';
  // A valid existing advanced Macro action remains intact, not silently normalized away.
  custom.macros = [{
    id: 'macro.opaque', name: '既存アクション保持',
    actions: [{actionID: 'system.dismissKeyboard', arguments: {}}]
  }];
  await page.locator('#profile-file').setInputFiles({
    name: 'custom-profile.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(custom), 'utf8'),
  });
  await page.waitForFunction(() => document.querySelector('#profile-name')?.textContent?.includes('外部Profile復元テスト'));
  assert.equal(await page.locator('#macro-select option').count(), 1);
  await page.locator('#macro-actions').selectOption('0');
  assert.equal(await page.locator('#macro-edit-action').isDisabled(), true);
  assert.ok((await page.locator('#macro-action-hint').innerText()).includes('読み取り専用'));
  await page.locator('#macro-new-action').click();
  await page.locator('#macro-action-type').selectOption('noop');
  await page.locator('#macro-add-action').click();
  assert.equal(await page.locator('#macro-actions option').count(), 2);
  assert.ok((await page.locator('#macro-actions option').first().innerText()).includes('system.dismissKeyboard'));
  // Hold authoring stays serializable across explicit Save, Reload, and offline.
  await page.locator('button.key[data-entry-id="kana.a"]').click();
  await page.locator('#hold-delay').fill('480');
  await page.locator('#hold-open').click();
  const savedHoldBoard = await page.locator('#board-picker').inputValue();
  assert.match(savedHoldBoard, /^board\.user\.hold\./);
  await page.locator('#hold-insert-text').fill('保存された長押し面');
  await page.locator('#hold-apply-insert').click();
  assert.equal((await page.locator('#board .key-label').innerText()).trim(), '保存された長押し面');
  await page.locator('#hold-back').click();
  assert.equal(await page.locator('#hold-open').getAttribute('data-mode'), 'open');
  await page.locator('#save-local').click();
  await page.waitForFunction(() => document.querySelector('#save-info')?.textContent?.includes('ブラウザに保存済'));
  await page.reload({waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => document.querySelector('#rust-status')?.textContent === 'Rust稼働中');
  await page.waitForFunction(() => document.querySelector('#profile-name')?.textContent?.includes('外部Profile復元テスト'));
  assert.ok((await page.locator('#save-info').innerText()).includes('ブラウザに保存済'));
  // Offline W4: use installed service-worker cache, not browser HTTP/network.
  // Browser-only acceptance; real iPhone Safari/A2HS remains device-gated.
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    if (!reg.active) throw new Error('PWA service worker did not activate');
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, {timeout: 20000});
  await context.setOffline(true);
  try {
    await page.reload({waitUntil: 'domcontentloaded'});
    await page.waitForFunction(() =>
      document.querySelector('#rust-status')?.textContent === 'Rust稼働中'
      && document.querySelector('#profile-name')?.textContent?.includes('外部Profile復元テスト')
      && document.querySelector('#save-info')?.textContent?.includes('ブラウザに保存済'),
      null, {timeout: 20000});
    assert.ok((await page.locator('#profile-name').innerText()).includes('外部Profile復元テスト'),
      'Offline launch must restore local imported Profile, not reset to builtin');
    assert.ok((await page.locator('#save-info').innerText()).includes('ブラウザに保存済'));
    await page.locator('#mode-edit').click();
    await page.locator('button.key[data-entry-id="kana.a"]').click();
    assert.equal(await page.locator('#hold-open').getAttribute('data-mode'), 'open',
      'saved authored Hold must survive browser restart and offline recovery');
    await page.locator('#hold-open').click();
    assert.equal(await page.locator('#board-picker').inputValue(), savedHoldBoard);
    assert.equal((await page.locator('#board .key-label').innerText()).trim(), '保存された長押し面');
    assert.equal(await page.locator('#hold-insert-text').inputValue(), '保存された長押し面',
      'offline restored output is a persisted Rust text.insert action');
    await page.locator('#hold-back').click();
    await page.locator('#mode-test').click();
    assert.ok(await page.locator('button.key[data-entry-id="kana.a"] .flick-guide').count() >= 4,
      'Offline runtime must still expose canonical Rust flick guides');
    await page.locator('button.key[data-entry-id="kana.a"]').click();
    await page.waitForFunction(() =>
      document.querySelector('#status')?.textContent?.includes('Rust判定を実行'), null, {timeout: 15000});
    const sample = await page.evaluate(async () => {
      const r = await fetch('./default-ja.json');
      if (!r.ok) throw new Error('Cached public default-ja.json response failed: ' + r.status);
      return (await r.json()).schema;
    });
    assert.equal(sample, 'gesture-ime.profile.v3');
    console.log('W4 browser OFFLINE service-worker Wasm boot + local Profile recovery + Rust flick trace PASS');
  } finally {
    await context.setOffline(false);
  }
  // Deliberately defer browser I/O completion; use real Wasm editor and synthetic Profiles.
  await page.locator('#mode-edit').click();
  await page.evaluate(() => {
    const original = File.prototype.text;
    File.prototype.text = function() {
      if (this.name !== 'delayed-profile.json') return original.call(this);
      return original.call(this).then(text => new Promise(resolve => {
        window.releaseProfileRead = () => resolve(text);
      }));
    };
    window.restoreProfileRead = () => { File.prototype.text = original; };
  });
  const delayed = {...custom, id: 'user.web.delayed', name: '遅い読込'};
  const newer = {...custom, id: 'user.web.newer', name: '新しい読込'};
  const rename = async name => {
    await page.locator('#profile-title').fill(name);
    await page.locator('#rename-profile').click();
  };
  const importFixture = (name, profile) => page.locator('#profile-file').setInputFiles({
    name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(profile), 'utf8'),
  });
  const releaseRead = async () => {
    await page.evaluate(() => { window.releaseProfileRead(); delete window.releaseProfileRead; });
  };
  await importFixture('delayed-profile.json', delayed);
  await page.waitForFunction(() => typeof window.releaseProfileRead === 'function');
  await rename('読込中の編集');
  await releaseRead();
  await page.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('現在のProfileを保持'));
  assert.equal(await page.locator('#profile-title').inputValue(), '読込中の編集');
  assert.ok((await page.locator('#save-info').innerText()).includes('未保存の編集'));

  page.once('dialog', dialog => dialog.accept());
  await importFixture('delayed-profile.json', delayed);
  await page.waitForFunction(() => typeof window.releaseProfileRead === 'function');
  page.once('dialog', dialog => dialog.accept());
  await importFixture('newer-profile.json', newer);
  await page.waitForFunction(() => document.querySelector('#profile-name')?.textContent?.includes('新しい読込'));
  await releaseRead();
  await page.waitForFunction(() => document.querySelector('#profile-file')?.value === '');
  assert.equal(await page.locator('#profile-title').inputValue(), '新しい読込');
  await page.evaluate(() => window.restoreProfileRead());

  // Delay the built-in reset's actual fetch result, then edit before it resolves.
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = function(...args) {
      const result = original.apply(this, args);
      if (args[0] !== './default-ja.json') return result;
      return result.then(response => new Promise(resolve => {
        window.releaseReset = () => resolve(response);
      }));
    };
    window.restoreReset = () => { window.fetch = original; };
  });
  await page.locator('#reset-profile').click();
  await page.waitForFunction(() => typeof window.releaseReset === 'function');
  await rename('初期化中の編集');
  await page.evaluate(() => { window.releaseReset(); window.restoreReset(); });
  await page.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('現在のProfileを保持'));
  assert.equal(await page.locator('#profile-title').inputValue(), '初期化中の編集');

  // Defer only delivery of the real IndexedDB readwrite transaction's complete event.
  // The actual persisted snapshot has already been committed when this barrier is reached.
  const holdSave = () => page.evaluate(() => {
    const proto = IDBTransaction.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'oncomplete');
    Object.defineProperty(proto, 'oncomplete', {...descriptor, set(handler) {
      if (this.mode === 'readwrite' && this.objectStoreNames.contains('profiles')) {
        descriptor.set.call(this, event => {
          window.releaseSave = () => handler.call(this, event);
        });
      } else {
        descriptor.set.call(this, handler);
      }
    }});
    window.restoreSave = () => Object.defineProperty(proto, 'oncomplete', descriptor);
  });
  const releaseSave = () => page.evaluate(() => {
    window.releaseSave(); delete window.releaseSave; window.restoreSave();
  });
  await holdSave();
  await page.locator('#save-local').click();
  await page.waitForFunction(() => typeof window.releaseSave === 'function');
  await rename('保存中の編集');
  await releaseSave();
  await page.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('以降の編集は未保存'));
  assert.equal(await page.locator('#profile-title').inputValue(), '保存中の編集');
  assert.ok((await page.locator('#save-info').innerText()).includes('未保存の編集'));

  await holdSave();
  await page.locator('#save-local').click();
  await page.waitForFunction(() => typeof window.releaseSave === 'function');
  page.once('dialog', dialog => dialog.accept());
  await importFixture('different-profile.json', delayed);
  await page.waitForFunction(() => document.querySelector('#profile-name')?.textContent?.includes('遅い読込'));
  await releaseSave();
  // Wait for the promise continuation, not an arbitrary sleep.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  assert.equal(await page.locator('#profile-title').inputValue(), '遅い読込');
  assert.ok((await page.locator('#save-info').innerText()).includes('未変更・端末未保存'));
  await page.locator('#save-local').click();
  await page.waitForFunction(() => document.querySelector('#save-info')?.textContent?.includes('ブラウザに保存済'));
  await page.reload({waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => document.querySelector('#rust-status')?.textContent === 'Rust稼働中');
  assert.ok((await page.locator('#profile-name').innerText()).includes('遅い読込'));
  console.log('S-R4 delayed read/reset/save cannot replace newer editor state PASS');

  // #275: canonical Wasm and overlapping real touch contacts.
  const loggerContext = await browser.newContext({
    viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true,serviceWorkers:'block'
  });
  try {
    const logger = await loggerContext.newPage();
    logger.on('pageerror', error => errors.push(String(error)));
    // Real same-origin Mozc worker/dictionary, not mocked conversion.
    await logger.goto('http://127.0.0.1:8765/flick-log.html');
    await logger.waitForFunction(()=>document.querySelector('#status')?.textContent.includes('入力可能'));
    await logger.waitForFunction(()=>document.querySelector('#dictionary-status')?.textContent.includes('Mozc変換 使用可能'),null,{timeout:120000});
    const key = id => logger.locator('[data-entry-id="'+id+'"]');
    const output = () => logger.locator('#output').innerText();
    const emoji=await key('utility.open').boundingBox(), small=await key('kana.transform').boundingBox();
    assert.ok(emoji.x<small.x&&Math.abs(emoji.y-small.y)<2,'small kana key right of emoji');
    await key('kana.a').tap();
    assert.equal(await output(),'あ');
    const a = await key('kana.a').boundingBox();
    const cdp=await loggerContext.newCDPSession(logger);
    const pt=(box,id,dx=0,dy=0)=>({x:box.x+box.width/2+dx,y:box.y+box.height/2+dy,id});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt(a,1)]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[pt(a,1,-a.width*.8)]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await logger.waitForFunction(()=>document.querySelector('#reading')?.textContent==='あい');
    await logger.locator('[data-candidate="愛"]').first().click({timeout:20000});
    assert.equal(await output(),'愛');
    const ka=await key('kana.ka').boundingBox(), sa=await key('kana.sa').boundingBox();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt(ka,2)]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt(ka,2),pt(sa,3)]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await logger.waitForFunction(()=>document.querySelector('#reading')?.textContent.length===2);
    const beforeTransform=await logger.locator('#reading').innerText();
    await key('kana.transform').tap();
    assert.equal((await logger.locator('#reading').innerText()).slice(0,1),beforeTransform.slice(0,1));
    assert.notEqual(await logger.locator('#reading').innerText(),beforeTransform);
    await key('edit.delete').tap();
    assert.equal(await output(),'愛'+beforeTransform.slice(0,1));
    await key('text.enter').tap();
    assert.equal(await logger.locator('#committed').innerText(),'愛'+beforeTransform.slice(0,1));
    assert.equal(await logger.locator('#reading').innerText(),'');
    // Inflected words must come from actual Mozc; input by real touch.
    const prefix=await logger.locator('#committed').innerText();
    const flick=async(id,dx,dy)=>{
      const box=await key(id).boundingBox();
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt(box,10)]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[pt(box,10,dx*box.width*.8,dy*box.height*.8)]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    };
    await key('kana.ta').tap();await flick('kana.ha',1,0);await key('kana.transform').tap();
    await key('kana.ma').tap();await flick('kana.sa',-1,0);await key('kana.ta').tap();
    assert.equal(await logger.locator('#reading').innerText(),'たべました');
    await logger.locator('[data-candidate="食べました"]').first().click({timeout:20000});
    assert.equal(await logger.locator('#committed').innerText(),prefix+'食べました');
    // A multiword phrase has a whole-reading candidate, not isolated dictionary hits.
    await flick('kana.ka',-1,0);await flick('kana.ya',0,1);await key('kana.transform').tap();
    await flick('kana.a',0,-1);await key('kana.ha').tap();
    assert.equal(await logger.locator('#reading').innerText(),'きょうは');
    await logger.locator('[data-candidate="今日は"]').first().click({timeout:20000});
    assert.equal(await logger.locator('#committed').innerText(),prefix+'食べました今日は');
    const downloadPromise=logger.waitForEvent('download');
    await logger.locator('#export').click();
    const download=await downloadPromise;
    const data=JSON.parse(await (await import('node:fs/promises')).readFile(await download.path(),'utf8'));
    assert.equal(data.schema,'gesture-ime.flick-log.v1');
    assert.equal(data.dropped,0);
    assert.ok(data.records.some(r=>r.kind==='down'&&r.otherContacts.length>0),'second simultaneous contact must be recorded');
    assert.ok(data.records.some(r=>r.kind==='move'&&Number.isFinite(r.point.eventMs)));
    assert.ok(data.records.some(r=>r.kind==='result'&&r.actions.some(a=>a.actionID==='text.insert')));
    assert.ok(data.records.some(r=>r.kind==='candidate'&&r.selected.text==='愛'));
    assert.equal(data.final.committed,prefix+'食べました今日は');
    assert.ok(data.dictionarySource.includes('Mozc'));
    assert.ok(data.records.some(r=>r.kind==='candidates-presented'&&r.reading==='たべました'&&r.candidates.some(c=>c.text==='食べました'&&c.source==='mozc')));
    // #279: stable reference geometry, candidate cycle, text insertion and live Stage hints.
    const box=await logger.locator('#board').boundingBox();
    assert.ok(Math.abs(box.height-390*375/710)<3,'screenshot reference board height');
    assert.ok(Math.abs(844-box.y-box.height-390*143/710)<3,'screenshot reference bottom clearance');
    const kanaBox=await key('kana.a').boundingBox();
    assert.ok(Math.abs(kanaBox.width-390*132/710)<3,'reference key width');
    assert.ok(Math.abs(kanaBox.height-390*88/710)<3,'reference key height');
    await key('kana.a').tap();await flick('kana.a',-1,0);
    await logger.locator('[data-candidate="愛"]').first().waitFor({timeout:20000});
    const first=await logger.locator('#candidates button').first().getAttribute('data-candidate');
    await key('text.space').tap();
    assert.equal(await logger.locator('.candidate-selected').getAttribute('data-candidate'),first);
    const second=await logger.locator('#candidates button').nth(1).getAttribute('data-candidate');
    await key('text.space').tap();
    assert.equal(await logger.locator('.candidate-selected').getAttribute('data-candidate'),second);
    await key('text.enter').tap();
    assert.equal(await logger.locator('#reading').innerText(),'');
    // Actual Mozc reverse conversion, preserving the previously committed text.
    await key('kana.a').tap();await flick('kana.a',-1,0);
    await logger.locator('[data-candidate="愛"]').first().click({timeout:20000});
    const original=await logger.locator('#committed').innerText();
    await logger.locator('#select-range').click();await logger.locator('#cursor-left').click();
    await logger.locator('#reconvert').click();
    await logger.waitForFunction(()=>document.querySelector('#reading')?.textContent.length>0);
    await logger.locator('[data-candidate="愛"]').first().click({timeout:20000});
    assert.equal(await logger.locator('#committed').innerText(),original);
    // Cursor and insertion preserve the suffix.
    const whole=await logger.locator('#committed').innerText();
    await logger.locator('#cursor-left').click();await key('kana.a').tap();await key('text.enter').tap();
    assert.equal(await logger.locator('#output').innerText(),whole.slice(0,-1)+'あ'+whole.slice(-1));
    // Conventional punctuation directions; actual canonical outcome.
    await flick('punctuation',-1,0);await flick('punctuation',1,0);
    assert.ok((await logger.locator('#output').innerText()).includes('、。'));
    await key('mode.numbers').tap();
    assert.equal(await key('num.1').locator('.sub-legend').count(),1);
    assert.equal(await key('num.1').locator('.guide').count(),0);
    await key('mode.symbols').tap();
    const arrow=await key('sym.arrow').boundingBox();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt(arrow,11)]});
    await logger.locator('.flick-hint[data-board-id="board.symbols.sym.arrow.flick"]').waitFor();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[pt(arrow,11,arrow.width*.85,-arrow.height*.85)]});
    await logger.locator('.flick-hint[data-board-id="board.symbols.sym.arrow.stage2"]').waitFor({timeout:5000});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
    await logger.waitForFunction(()=>document.querySelectorAll('.flick-hint').length===0,null,{timeout:2000});
    // Return to kana from symbol layer; prove physical 25px threshold,
    // short movement tap, 45-degree boundary, spacing hit area and fast-tap hint.
    await key('mode.hira').tap();
    await logger.locator('#cursor-right').click();
    const gesturePx=async(id,dx,dy)=>{
      const b=await key(id).boundingBox();
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt(b,12)]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[pt(b,12,dx,dy)]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    };
    await gesturePx('kana.na',0,-17);
    assert.equal(await logger.locator('#reading').innerText(),'な');
    await gesturePx('kana.na',0,-32);
    assert.equal(await logger.locator('#reading').innerText(),'なぬ');
    await gesturePx('kana.a',-31,20);
    await gesturePx('kana.a',-20,31);
    assert.equal(await logger.locator('#reading').innerText(),'なぬいお');
    // Gap between adjacent physical keys is a touch target.
    const ab=await key('kana.a').boundingBox(),kb=await key('kana.ka').boundingBox();
    const gap={x:ab.x+ab.width+(kb.x-ab.x-ab.width)*.25,y:ab.y+ab.height/2,id:13};
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[gap]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    assert.equal(await logger.locator('#reading').innerText(),'なぬいおあ');
    // Chromium may expand the native touch target into gaps and report a
    // snapped coordinate. Independently exercise our own board fallback
    // with an unadjusted coordinate in the same physical gap.
    await logger.evaluate(({x,y})=>{
      const board=document.querySelector('#board');
      const args={bubbles:true,cancelable:true,pointerId:98,pointerType:'touch',button:0,clientX:x,clientY:y};
      board.dispatchEvent(new PointerEvent('pointerdown',args));board.dispatchEvent(new PointerEvent('pointerup',args));
    },gap);
    assert.equal(await logger.locator('#reading').innerText(),'なぬいおああ');
    // Pending conversion leaves previous nodes mounted and rejects obsolete taps.
    await logger.waitForFunction(()=>document.querySelector('#candidates')?.getAttribute('aria-busy')==='false');
    // Synchronously force a new kana before the asynchronous worker result
    // so the pending-frame invariant is deterministic.
    const pendingFrame=await logger.evaluate(()=>{
      const old=document.querySelector('#candidates button'),b=document.querySelector('[data-entry-id="kana.a"]');
      const r=b.getBoundingClientRect(),args={bubbles:true,cancelable:true,pointerId:99,pointerType:'touch',button:0,clientX:r.x+r.width/2,clientY:r.y+r.height/2};
      b.dispatchEvent(new PointerEvent('pointerdown',args));b.dispatchEvent(new PointerEvent('pointerup',args));
      const sameNode=old===document.querySelector('#candidates button'),busy=document.querySelector('#candidates').getAttribute('aria-busy');
      old.click();
      return {sameNode,busy,reading:document.querySelector('#reading').textContent,hints:document.querySelectorAll('.flick-hint').length};
    });
    assert.deepEqual(pendingFrame,{sameNode:true,busy:'true',reading:'なぬいおあああ',hints:0});
    await logger.waitForFunction(()=>document.querySelector('#candidates')?.getAttribute('aria-busy')==='false');
    assert.equal(await logger.locator('#reading').innerText(),'なぬいおあああ');
    // On hold, the same hint cell DOM identity survives a retarget.
    const hb=await key('kana.a').boundingBox();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt(hb,14)]});
    await logger.locator('.flick-hint:not([hidden])').waitFor({timeout:5000});
    await logger.evaluate(()=>{window.__hintCell=document.querySelector('.flick-hint .hint-cell');});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[pt(hb,14,-32,0)]});
    await logger.waitForFunction(()=>document.querySelector('.hint-active')?.dataset.entryId==='kana.a.w');
    assert.equal(await logger.evaluate(()=>window.__hintCell===document.querySelector('.flick-hint .hint-cell')),true);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
    await logger.waitForFunction(()=>document.querySelectorAll('.flick-hint').length===0,null,{timeout:2000});
    // Actual calibrated threshold is independent of key height.
    await logger.evaluate(()=>{const r=document.getElementById('flick-threshold');r.value='30';r.dispatchEvent(new Event('change'));});
    await gesturePx('kana.na',0,-29);
    assert.equal(await logger.locator('#reading').innerText(),'なぬいおあああな');
    await gesturePx('kana.na',0,-35);
    assert.equal(await logger.locator('#reading').innerText(),'なぬいおあああなぬ');
    const calibrationDownload=logger.waitForEvent('download');
    await logger.locator('#export').click();
    const calibrationData=JSON.parse(await (await import('node:fs/promises')).readFile(await (await calibrationDownload).path(),'utf8'));
    assert.equal(calibrationData.layoutVariant,'simeji-reference-v4');
    assert.equal(calibrationData.calibration.thresholdPx,30);
    assert.equal(calibrationData.dropped,0);
    assert.ok(calibrationData.records.some(r=>r.kind==='candidate-stale-rejected'));
    assert.ok(calibrationData.records.some(r=>r.kind==='down'&&r.hitSource==='gap'));
    assert.ok(calibrationData.records.some(r=>r.kind==='down'&&r.thresholdPx===25&&r.replayCell.width===62.5&&r.replayCell.height===62.5&&r.logicalCell.width===2*r.gridAtom.width&&r.logicalCell.height===2*r.gridAtom.height));
    // Audit: utility direct inserts are atomic and grapheme deletion never
    // leaves a variation selector or half of a visible emoji behind.
    await key('text.enter').tap();
    await logger.locator('#cursor-right').click();
    const beforeUtility=await output();
    await key('utility.open').tap();
    await key('utility.phrase.0').tap();
    assert.equal(await output(),beforeUtility+'ありがとう');
    assert.equal(await logger.locator('#reading').innerText(),'');
    await key('utility.nav.emoji').tap();await key('utility.emoji.5').tap();
    assert.equal(await output(),beforeUtility+'ありがとう❤️');
    await key('utility.back').tap();await key('edit.delete').tap();
    assert.equal(await output(),beforeUtility+'ありがとう');
    // Determine the engine's actual first candidate (not an assumed rank).
    await key('kana.a').tap();await flick('kana.a',-1,0);
    await logger.locator('[data-candidate="愛"]').first().waitFor({timeout:20000});
    const bestAi=await logger.locator('#candidates button').first().getAttribute('data-candidate');
    await key('edit.delete').tap();await key('edit.delete').tap();
    // Ordinary input following a queued convert+confirm must not erase the
    // conversion intent, even when the worker response has not arrived yet.
    await logger.evaluate(()=>{
      function tap(id,pointerId){const b=document.querySelector('[data-entry-id="'+id+'"]'),r=b.getBoundingClientRect(),args={bubbles:true,cancelable:true,pointerId,pointerType:'touch',button:0,clientX:r.x+r.width/2,clientY:r.y+r.height/2};b.dispatchEvent(new PointerEvent('pointerdown',args));b.dispatchEvent(new PointerEvent('pointerup',args));}
      tap('kana.a',101);
      // い using actual canonical displacement
      const b=document.querySelector('[data-entry-id="kana.a"]'),r=b.getBoundingClientRect(),args={bubbles:true,cancelable:true,pointerId:102,pointerType:'touch',button:0,clientX:r.x+r.width/2,clientY:r.y+r.height/2};
      b.dispatchEvent(new PointerEvent('pointerdown',args));b.dispatchEvent(new PointerEvent('pointerup',{...args,clientX:args.clientX-45}));
      tap('text.space',103);tap('text.enter',104);tap('kana.na',105);
    });
    await logger.waitForFunction(()=>document.querySelector('#reading')?.textContent==='な');
    assert.ok((await output()).endsWith(bestAi+'な'));
    // A lost window focus cancels outstanding touches and clears hints.
    const cancelBox=await key('kana.a').boundingBox();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt(cancelBox,15)]});
    await logger.evaluate(()=>window.dispatchEvent(new Event('blur')));
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    assert.equal(await logger.locator('.key.pressed,.flick-hint').count(),0);
    assert.equal(await logger.locator('#reading').innerText(),'な');
    // Sixth physical feedback: punctuation must NOT commit preedit.
    await key('text.enter').tap();await logger.locator('#cursor-right').click();
    await key('kana.a').tap();
    await gesturePx('punctuation',-55,0);
    assert.equal(await logger.locator('#reading').innerText(),'あ、');
    await key('kana.ka').tap();await gesturePx('punctuation',96,-33);
    assert.equal(await logger.locator('#reading').innerText(),'あ、か。');
    const punctBox=await key('punctuation').boundingBox();
    const turn=async(dx,dy)=>{
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt(punctBox,16)]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[pt(punctBox,16,dx,0)]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[pt(punctBox,16,dx,dy)]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    };
    await turn(35,-35);await turn(-35,35);
    assert.equal(await logger.locator('#reading').innerText(),'あ、か。！…');
    // Mode positions stable; return to kana in slot 3.
    const modePositions=async()=>Promise.all(['mode.symbols','mode.numbers'].map(async id=>(await key(id).boundingBox()).y));
    const modes=await modePositions();await key('mode.numbers').tap();assert.deepEqual(await modePositions(),modes);
    await key('mode.symbols').tap();assert.deepEqual(await modePositions(),modes);
    await key('mode.hira').tap();assert.deepEqual(await modePositions(),modes);
    // Left delete retains the preceding boundary and deletes the current run.
    await key('kana.na').tap();await key('kana.na').tap();
    await gesturePx('edit.delete',-100,0);
    assert.equal(await logger.locator('#reading').innerText(),'あ、か。！…');
    await key('edit.delete').tap();
    assert.equal(await logger.locator('#reading').innerText(),'あ、か。！');
    // Preserve a selected conversion surface when adding a symbol, with no
    // committed prefix change until explicit confirmation.
    await key('text.enter').tap();await logger.locator('#cursor-right').click();
    await key('kana.a').tap();await flick('kana.a',-1,0);
    await logger.locator('[data-candidate="愛"]').first().waitFor({timeout:20000});
    await key('text.space').tap();
    const chosen=await logger.locator('#reading').innerText(),committedBeforeSymbol=await logger.locator('#committed').innerText();
    await gesturePx('punctuation',55,0);
    assert.equal(await logger.locator('#reading').innerText(),chosen+'。');
    assert.equal(await logger.locator('#committed').innerText(),committedBeforeSymbol);
    await logger.waitForFunction(()=>document.querySelector('#candidates')?.getAttribute('aria-busy')==='false');
    assert.equal(await logger.locator('#reading').innerText(),chosen+'。');
    await key('text.enter').tap();
    assert.ok((await output()).endsWith(chosen+'。'));
    // Two immediate Enter actions: first confirms pending conversion, second
    // resolves in the new context and inserts a newline.
    await logger.evaluate(()=>{
      function tap(id,pointerId,dx=0){const b=document.querySelector('[data-entry-id="'+id+'"]'),r=b.getBoundingClientRect(),args={bubbles:true,cancelable:true,pointerId,pointerType:'touch',button:0,clientX:r.x+r.width/2,clientY:r.y+r.height/2};b.dispatchEvent(new PointerEvent('pointerdown',args));b.dispatchEvent(new PointerEvent('pointerup',{...args,clientX:args.clientX+dx}));}
      tap('kana.a',111);tap('kana.a',112,-45);tap('text.space',113);tap('text.enter',114);tap('text.enter',115);tap('kana.na',116);
    });
    await logger.waitForFunction(()=>document.querySelector('#reading')?.textContent==='な');
    assert.ok((await output()).endsWith(bestAi+'\nな'));
    // Actual shipped Mozc-derived prediction lexicon, no mock data.
    await logger.waitForFunction(()=>document.querySelector('#prediction-status')?.textContent.includes('使用可能'),null,{timeout:20000});
    const suggestionProof=await logger.evaluate(async()=>{
      const {PredictionIndex}=await import('./prediction-index.js');
      const p=new PredictionIndex(await (await fetch('./vendor/mozc/prediction-index.json')).json());
      return {prefix:p.complete('きょ',8),correction:p.correct('だおぶ',8),exact:p.exact('だいぶ'),revision:p.revision};
    });
    assert.equal(suggestionProof.revision,'3f235b4eb6fcff7d14ef5f0fb8ee56de7ee4c732');
    assert.ok(suggestionProof.prefix.some(r=>r[0].startsWith('きょ')&&r[0].length>2));
    assert.ok(suggestionProof.exact.length>0,'real dictionary contains correct reading');
    assert.ok(suggestionProof.correction.some(r=>r[0]==='だいぶ'),'same-row correction offers observed alternative');
    console.log('#279 Mozc-derived prefix prediction and explicit same-row correction PASS');
    // #283 real shared state: one-shot upper, caps, and hold before release.
    await key('text.enter').tap();await logger.locator('#cursor-right').click();
    await key('mode.alpha').tap();
    const beforeLatin=await output();
    await key('alpha.shift').tap();await key('alpha.abc').tap();await key('alpha.abc').tap();
    assert.equal(await output(),beforeLatin+'Aa');
    await key('alpha.shift').tap();await key('alpha.shift').tap();
    await key('alpha.abc').tap();await key('alpha.abc').tap();
    assert.equal(await output(),beforeLatin+'AaAA');
    await key('alpha.shift').tap();await key('alpha.abc').tap();
    assert.equal(await output(),beforeLatin+'AaAAa');
    await key('mode.hira').tap();
    const del=await key('edit.delete').boundingBox();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt(del,17)]});
    await logger.waitForFunction((before)=>document.querySelector('#output')?.textContent.length<=before-2,(await output()).length,{timeout:3000});
    const duringHold=await output();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
    assert.equal(await output(),duringHold);
    console.log('#283 stateful shared Rust: Latin Shift/caps, incremental hold and cancel PASS');
    console.log('#279 sixth feedback: preserved symbol preedit, left/right and staged punctuation, stable mode slots, boundary deletion PASS');
    console.log('#279 host integrity: direct insert, grapheme delete, queued confirm/order, focus cancellation PASS');
    await logger.screenshot({path:join(process.env.RUNNER_TEMP||'.','gesture-ime-flick-reference.png'),fullPage:true});
    console.log('#279 flick logger: reference geometry, adjustable physical threshold, cardinal boundary, gap hit, stable hint/candidate identity, stale rejection, candidate cycle, cursor/reconversion, punctuation, numeric legends, second-stage hints PASS');
    console.log('#275 flick logger: Wasm cardinal/tap, two-contact overlap, dictionary selection, correction, JSON download PASS');
  } finally { await loggerContext.close(); }

  // Main PWA product route uses the same stateful input host without log
  // collection. Exact editor Profile handoff preserves unsaved editor state.
  const productContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  try{
    const product=await productContext.newPage();product.on('pageerror',error=>errors.push(String(error)));
    await product.goto('http://127.0.0.1:8765/');
    await product.locator('#mode-input').waitFor();await product.locator('#mode-input').click({timeout:25000});
    const frame=product.frameLocator('#input-frame');
    await frame.locator('[data-entry-id="kana.a"]').waitFor({timeout:25000});
    assert.equal(await frame.locator('#export').isVisible(),false);
    assert.equal(await frame.locator('#copy-text').isVisible(),true);
    await frame.locator('[data-entry-id="kana.a"]').tap();
    assert.equal(await frame.locator('#output').innerText(),'あ');
    await frame.locator('#back-link').click();
    await product.locator('#input-dialog').waitFor({state:'hidden',timeout:25000});
    assert.equal(await product.locator('#input-dialog').isVisible(),false);
    await product.locator('#mode-edit').click();
    await product.locator('[data-entry-id="kana.a"]').click();
    await product.locator('#entry-text').fill('編集中');
    await product.locator('#apply-key-text').click();
    await product.locator('#mode-profile-input').click();
    await frame.locator('[data-entry-id="kana.a"]').waitFor({timeout:25000});
    assert.equal(await frame.locator('[data-entry-id="kana.a"] .key-label').innerText(),'編集中');
    await frame.locator('#back-link').click();
    assert.equal(await product.locator('[data-entry-id="kana.a"] .key-label').innerText(),'編集中');
    console.log('#205 PWA real input: shared stateful host, reference and exact unsaved Profile, no measurement log PASS');
  }finally{await productContext.close();}
  if (errors.length) throw new Error('browser pageerror: ' + errors.join('; '));

  await page.screenshot({path: join(process.env.RUNNER_TEMP || '.', 'gesture-ime-mobile-smoke.png'), fullPage: true});
  console.log('M3b browser Rust/Wasm editor → Undo/Redo → IndexedDB save → reload → gesture + invalid file PASS');
  await context.close();
} finally {
  await browser.close();
}
