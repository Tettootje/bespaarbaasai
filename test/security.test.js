import test from 'node:test';
import assert from 'node:assert/strict';
import {readJsonBodyLimited,addStaticSecurityHeaders} from '../src/index.js';

test('bounded JSON reader accepts valid JSON and rejects oversized bodies',async()=>{
 const good=await readJsonBodyLimited(new Request('https://example.test',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'merge',results:[]})}),100);
 assert.deepEqual(good.value,{mode:'merge',results:[]});
 const large=await readJsonBodyLimited(new Request('https://example.test',{method:'POST',body:JSON.stringify({data:'x'.repeat(1000)})}),100);
 assert.equal(large.error,'too_large');
});
test('bounded JSON reader rejects malformed and non-object JSON',async()=>{
 for(const body of ['{broken','null','[]','"text"']){
  const result=await readJsonBodyLimited(new Request('https://example.test',{method:'POST',body}),100);
  assert.equal(result.error,'invalid');
 }
});
test('static asset responses include baseline browser security headers',()=>{
 const response=addStaticSecurityHeaders(new Response('ok'));
 assert.equal(response.headers.get('x-content-type-options'),'nosniff');
 assert.equal(response.headers.get('x-frame-options'),'DENY');
 assert.equal(response.headers.get('referrer-policy'),'strict-origin-when-cross-origin');
 assert.equal(response.headers.get('permissions-policy'),'camera=(), microphone=(), geolocation=()');
});

test('interrupted upload returns a controlled validation error and releases stream lock',async()=>{
 const body=new ReadableStream({start(controller){controller.error(new Error('connection lost'));}});
 const request=new Request('https://example.test',{method:'POST',body,duplex:'half'});
 assert.deepEqual(await readJsonBodyLimited(request,100),{error:'invalid'});
 assert.equal(request.body.locked,false);
});
