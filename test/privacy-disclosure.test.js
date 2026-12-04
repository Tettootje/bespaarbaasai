import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');

test('privacy section discloses browser library and OCR data hosts',()=>{
 const start=html.indexOf('id="privacy"');
 const end=html.indexOf('</section>',start);
 assert.ok(start>=0&&end>start,'privacy section exists');
 const privacy=html.slice(start,end);
 for(const host of ['cdnjs.cloudflare.com','cdn.jsdelivr.net','cdn.sheetjs.com','tessdata.projectnaptha.com']){
  assert.ok(privacy.includes(host),'privacy section mentions '+host);
 }
 assert.match(privacy,/IP-adres en technische verzoekgegevens/);
 assert.match(privacy,/originele factuur niet naar deze CDN-hosts/);
 assert.match(privacy,/pagina-afbeeldingen en geselecteerde tekst/);
});
