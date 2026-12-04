import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

test('single-page vision request receives single-page instructions and supplier guidance',async()=>{
 let prompt;
 const env={RATE_LIMITER:{limit:async()=>({success:true})},AI:{run:async(model,options)=>{prompt=options.messages[1].content[0].text;return {response:JSON.stringify({page_type:'other',cost_rows:[],tariff_rows:[]})};}}};
 const request=new Request('https://example.test/api/analyze-energy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'page',pages:['data:image/png;base64,AAAA'],pageTexts:['']})});
 const result=await worker.fetch(request,env);
 assert.equal(result.status,200);
 assert.match(prompt,/^Analyseer uitsluitend deze ene pagina/);
 assert.match(prompt,/Budget Energie/);
 assert.doesNotMatch(prompt,/^Analyseer alle bijgevoegde pagina/);
});
