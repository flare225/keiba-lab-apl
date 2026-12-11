import {verifyOwnerSession} from '../src/mark-owner-server-v1.25.js';

const UPSTREAM='https://keiba-lab-api.sekai-no-bancyou.workers.dev/v1/lab/automatic-shadow-training?view=export&limit=24';
const send=(res,status,body)=>res.status(status).setHeader('cache-control','no-store').json(body);

export default async function handler(req,res,env=process.env,fetcher=fetch){
  if(req.method!=='GET')return send(res,405,{ok:false,error:'JSON出力はGETのみ対応しています。'});
  const origin=req.headers?.origin;
  const host=req.headers?.['x-forwarded-host']||req.headers?.host;
  if(origin){
    try{const u=new URL(origin);if(u.protocol!=='https:'||u.host!==host)return send(res,403,{ok:false,error:'同一画面から操作してください。'});}
    catch{return send(res,403,{ok:false,error:'同一画面から操作してください。'});}
  }
  if(String(req.headers?.['sec-fetch-site']||'').toLowerCase()==='cross-site')
    return send(res,403,{ok:false,error:'同一画面から操作してください。'});
  if(!env.LABO_MARK_SESSION_SECRET||!verifyOwnerSession(req,env.LABO_MARK_SESSION_SECRET))
    return send(res,401,{ok:false,error:'学習候補の出力にはLABO本人認証が必要です。先にアプリで本人認証してください。'});
  if(typeof env.LABO_MARK_DB_WRITE_TOKEN!=='string'||env.LABO_MARK_DB_WRITE_TOKEN.length<24)
    return send(res,503,{ok:false,error:'本番API接続用トークンが未設定です。'});
  try{
    const upstream=await fetcher(UPSTREAM,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(25000),
      headers:{authorization:'Bearer '+env.LABO_MARK_DB_WRITE_TOKEN,accept:'application/json'}});
    if(!(upstream.headers.get('content-type')||'').includes('application/json'))
      return send(res,502,{ok:false,error:'本番APIがJSON以外を返しました。'});
    const body=await upstream.json();
    if(!upstream.ok)return send(res,upstream.status,{ok:false,error:body?.error||'本番APIから学習候補を取得できませんでした。',upstreamStatus:upstream.status});
    if(body?.ok!==true||!Array.isArray(body.records)||body.exportedCount!==body.records.length)
      return send(res,502,{ok:false,error:'本番APIのエクスポート形式または件数が不正です。'});
    return send(res,200,body);
  }catch(error){
    return send(res,error?.name==='TimeoutError'?504:502,{ok:false,error:'本番APIへの接続に失敗しました。時間をおいて再試行してください。'});
  }
}
