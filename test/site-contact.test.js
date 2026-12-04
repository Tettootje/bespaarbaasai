import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
test('website footer exposes the public contact address',()=>{
 const footer=html.slice(html.indexOf('<footer'),html.indexOf('</footer>'));
 assert.match(footer,/mailto:info@bespaarbaasai\.nl/);
 assert.match(footer,/Contact: info@bespaarbaasai\.nl/);
});
