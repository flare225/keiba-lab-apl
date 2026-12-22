import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/lab-learning-export.js';
import {createOwnerSession} from '../src/mark-owner-server-v1.25.js';

function response(){
  return{statusCode:200,headers:{},body:null,status(n){this.statusCode=n;return this;},setHeader(k,v){this.headers[k]=v;return this;},json(v){this.body=v;return this;}};
}
function request(cookie=''){
  return{method:'GET',headers:{host:'keiba-lab-apl.vercel.app',origin:'https://keiba-lab-apl.vercel.app',cookie}};
}
const secret='session-secret-'.padEnd(40,'x');
const env={LABO_MARK_SESSION_SECRET:secret,LABO_MARK_DB_WRITE_TOKEN:'worker-write-token'.padEnd(32,'x')};
const ownerCookie='labo_owner_marks_v1='+createOwnerSession(secret);
const page=(records,nextCursor,totalSavedCount=records.length,version='v1',readOnly=true)=>({
  ok:true,format:'json',schemaVersion:1,exportedCount:records.length,totalSavedCount,nextCursor,version,
  records,readOnly,externalRequests:0
});

test('learning export rejects anonymous requests without contacting Worker',async()=>{
  const res=response();let called=false;
  await handler(request(),res,env,async()=>{called=true;throw Error('must not call');});
  assert.equal(res.statusCode,401);assert.equal(called,false);
});

test('learning export proxies full JSON with server-side bearer auth and no writes',async()=>{
  const payload=page([{raceKey:'2026-12-01:東京:11',record:{allFields:true},originalPrediction:{runners:[{horseNo:1}]},verification:{recordSha256Verified:true}}],null);
  let seen;
  const res=response();
  await handler(request(ownerCookie),res,env,async(url,options)=>{
    seen={url,options};
    return new Response(JSON.stringify(payload),{status:200,headers:{'content-type':'application/json'}});
  });
  assert.equal(res.statusCode,200);
  assert.equal(res.body.records[0].record.allFields,true);
  assert.equal(res.body.records[0].originalPrediction.runners[0].horseNo,1);
  assert.equal(seen.options.headers.authorization,'Bearer '+env.LABO_MARK_DB_WRITE_TOKEN);
  assert.equal(seen.options.method,'GET');
  assert.equal(res.body.readOnly,true);
});

test('learning export fetches every page sequentially and validates the final total',async()=>{
  const urls=[];
  const pages=[
    page([{id:1},{id:2}], 'cursor-2',3),
    page([{id:3}], null,3)
  ];
  const res=response();
  await handler(request(ownerCookie),res,env,async(url,options)=>{
    urls.push(new URL(url).searchParams.get('after'));
    assert.equal(options.method,'GET');
    return new Response(JSON.stringify(pages[urls.length-1]),{status:200,headers:{'content-type':'application/json'}});
  });
  assert.equal(res.statusCode,200);
  assert.deepEqual(urls,[null,'cursor-2']);
  assert.deepEqual(res.body.records.map(x=>x.id),[1,2,3]);
  assert.equal(res.body.pagesFetched,2);
  assert.equal(res.body.exportedCount,3);
});

test('learning export refuses a page that is not explicitly read-only',async()=>{
  const res=response();
  await handler(request(ownerCookie),res,env,async()=>new Response(JSON.stringify(page([{id:1}],null,1,'v1',false)),{status:200,headers:{'content-type':'application/json'}}));
  assert.equal(res.statusCode,502);
});

test('learning export refuses a changing version between pages',async()=>{
  let calls=0;
  const res=response();
  await handler(request(ownerCookie),res,env,async()=>{
    calls++;
    const payload=calls===1?page([{id:1}],'cursor-2',2,'v1'):page([{id:2}],null,2,'v2');
    return new Response(JSON.stringify(payload),{status:200,headers:{'content-type':'application/json'}});
  });
  assert.equal(res.statusCode,409);
  assert.equal(calls,2);
});
