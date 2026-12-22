import {verifyOwnerSession} from '../src/mark-owner-server-v1.25.js';

const UPSTREAM='https://keiba-lab-api.sekai-no-bancyou.workers.dev/v1/lab/automatic-shadow-training?view=export&limit=24';
const PAGE_SIZE=24;
const MAX_PAGES=100;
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
    const records=[];
    const seenCursors=new Set();
    let cursor=null;
    let totalSavedCount=null;
    let exportedAt=null;
    let version=null;
    let externalRequests=0;
    let pagesFetched=0;
    let completed=false;

    // Fetch sequentially through the authenticated proxy; never fan out requests.
    while(pagesFetched<MAX_PAGES){
      const url=new URL(UPSTREAM);
      if(cursor)url.searchParams.set('after',cursor);
      const upstream=await fetcher(url.toString(),{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(25000),
        headers:{authorization:'Bearer '+env.LABO_MARK_DB_WRITE_TOKEN,accept:'application/json'}});
      if(!(upstream.headers.get('content-type')||'').includes('application/json'))
        return send(res,502,{ok:false,error:'本番APIがJSON以外を返しました。'});
      const body=await upstream.json();
      if(!upstream.ok)return send(res,upstream.status,{ok:false,error:body?.error||'本番APIから学習候補を取得できませんでした。',upstreamStatus:upstream.status});
      if(body?.ok!==true||!Array.isArray(body.records)||body.exportedCount!==body.records.length||
        !Number.isInteger(body.totalSavedCount)||body.totalSavedCount<0||
        !(body.nextCursor===null||(typeof body.nextCursor==='string'&&body.nextCursor.length>0)))
        return send(res,502,{ok:false,error:'本番APIのエクスポート形式または件数が不正です。'});
      if(body.readOnly!==true)
        return send(res,502,{ok:false,error:'本番APIの読み取り専用確認が成立しません。JSONを確定しません。'});
      if(totalSavedCount===null){
        totalSavedCount=body.totalSavedCount;
        exportedAt=body.exportedAt||null;
        version=body.version||null;
      }else if(totalSavedCount!==body.totalSavedCount||version!==(body.version||null)){
        return send(res,409,{ok:false,error:'全ページ取得中に保存件数またはデータ版が変化しました。安全のためJSONを確定しません。'});
      }
      records.push(...body.records);
      if(records.length>totalSavedCount)
        return send(res,502,{ok:false,error:'取得件数が保存総件数を超えました。JSONを確定しません。'});
      pagesFetched++;
      externalRequests+=Number.isFinite(body.externalRequests)?body.externalRequests:0;
      if(body.nextCursor===null){completed=true;break;}
      if(seenCursors.has(body.nextCursor)||body.nextCursor===cursor)
        return send(res,502,{ok:false,error:'ページ取得カーソルが進まず、重複取得を検出しました。'});
      seenCursors.add(body.nextCursor);
      cursor=body.nextCursor;
    }

    if(!completed)
      return send(res,502,{ok:false,error:'ページ数が安全上限を超えました。JSONを確定しません。'});
    if(records.length!==totalSavedCount)
      return send(res,502,{ok:false,error:`全ページ取得後の件数が一致しません（取得:${records.length}件／保存:${totalSavedCount}件）。JSONを確定しません。`});

    return send(res,200,{
      ok:true,
      format:'json',
      schemaVersion:1,
      exportedAt,
      requestedPageSize:PAGE_SIZE,
      exportedCount:records.length,
      totalSavedCount,
      pagesFetched,
      records,
      nextCursor:null,
      readOnly:true,
      externalRequests,
      version
    });
  }catch(error){
    return send(res,error?.name==='TimeoutError'?504:502,{ok:false,error:'本番APIへの接続に失敗しました。時間をおいて再試行してください。'});
  }
}
