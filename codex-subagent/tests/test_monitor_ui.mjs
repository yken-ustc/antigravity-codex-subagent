
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../ui/src/monitor.js', import.meta.url), 'utf8');
const bundle = fs.readFileSync(new URL('../ui/dist/monitor.html', import.meta.url), 'utf8');
const script = bundle.match(/<script>([\s\S]+)<\/script>/)?.[1];
assert.ok(script, 'Build must contain one inline browser script');
new vm.Script(script);
assert.match(bundle, /<div id="root"><\/div>/);
assert.match(bundle, /prefers-reduced-motion: reduce/);
assert.match(bundle, /1\.0\.9/);

const document = { hidden: false };
const host = {};
const requests = [];
let answer;
host.callServerTool = (request) => {
  requests.push(request);
  return new Promise((resolve) => { answer = resolve; });
};
const context = {
  App: class { constructor() { return host; } },
  document,
  matchMedia: () => ({ matches: false }),
  setTimeout() {},
  clearTimeout() {},
};
const start = source.indexOf('const VERSION');
const end = source.indexOf('\ninit().catch(');
const ui = vm.runInNewContext(source.slice(start, end) + `
  render = () => {};
  renderQuota = () => {};
  renderToast = () => {};
  ({ state, detailsValue, populateDetails, fetchSnapshot })
`, context);

const diffBody = { innerHTML: '', scrollTop: 75, scrollLeft: 3 };
const closedDiff = { open: false, isConnected: true, lastElementChild: diffBody };
ui.detailsValue(closedDiff, 'diff', '+added\\n-removed');
assert.equal(diffBody.innerHTML, '');
closedDiff.open = true;
ui.populateDetails(closedDiff);
assert.match(diffBody.innerHTML, /diff-line diff-add/);
assert.equal(diffBody.scrollTop, 75);
assert.equal(diffBody.scrollLeft, 3);

const output = { textContent: '' };
const closedOutput = { open: false, isConnected: true, lastElementChild: output };
ui.detailsValue(closedOutput, 'text', '<file>');
assert.equal(output.textContent, '');
closedOutput.open = true;
ui.populateDetails(closedOutput);
assert.equal(output.textContent, '<file>');

const sessions = [{ thread_id: 'fixture', turns: [] }];
host.ontoolresult({ content: [{ type: 'text', text: JSON.stringify({ fingerprint: 'initial', sessions }) }] });
assert.equal(ui.state.sessions[0].thread_id, 'fixture');
const live = ui.fetchSnapshot();
assert.equal(requests[0].arguments.last_fingerprint, 'initial');
ui.fetchSnapshot({ force: true });
ui.fetchSnapshot({ force: true });
assert.equal(requests.length, 1);
answer({ isError: true, content: [{ type: 'text', text: 'host error' }] });
await live;
assert.equal(ui.state.sessions[0].thread_id, 'fixture');
assert.equal(ui.state.syncError, 'host error');
assert.equal(requests.length, 2);
assert.equal(requests[1].arguments.force, true);
answer({ structuredContent: { fingerprint: 'next', sessions }, content: [{ type: 'text', text: 'summary' }] });
await ui.state.inFlight;
assert.equal(ui.state.lastFingerprint, 'next');
assert.equal(ui.state.syncError, '');
document.hidden = true;
await ui.fetchSnapshot();
assert.equal(requests.length, 2);
console.log('[PASS] Built script syntax, lazy detail nodes, text-only first result, structured refresh, queued force, error retention and hidden polling guard.');

