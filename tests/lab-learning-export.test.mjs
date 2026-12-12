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

test('learning export rejects anonymous requests without contacting Worker',async()=>{
  const res=response();let called=false;
  await handler(request(),res,env,async()=>{called=true;throw Error('must not call');});
  assert.equal(res.statusCode,401);assert.equal(called,false);
});

test('learning export proxies full JSON with server-side bearer auth and no writes',async()=>{
  const payload={ok:true,format:'json',schemaVersion:1,exportedCount:1,totalSavedCount:1,nextCursor:null,version:'v1',records:[{raceKey:'2026-12-01:東京:11',record:{allFields:true},originalPrediction:{runners:[{horseNo:1}]},verification:{recordSha256Verified:true}}],readOnly:true,externalRequests:0};
  let seen;
  const cookie='labo_owner_marks_v1='+createOwnerSession(secret);
  const res=response();
  await handler(request(cookie),res,env,async(url,options)=>{
    seen={url,options};
    return new Response(JSON.stringify(payload),{status:200,headers:{'content-type':'application/json'}});
  });
  assert.equal(res.statusCode,200);
  assert.equal(res.body.records[0].record.allFields,true);
  assert.equal(res.body.records[0].originalPrediction.runners[0].horseNo,1);
  assert.equal(seen.options.headers.authorization,'Bearer '+env.LABO_MARK_DB_WRITE_TOKEN);
  assert.equal(seen.options.method,'GET');
});
