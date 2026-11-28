"use client";
import {useEffect,useMemo,useState} from 'react';
import {planImport,readZip,selectPages,workspaceSpace,ZIP_LIMIT,type ImportPlan} from '@/lib/notes-import';
import {normalizeText} from '@/lib/page-content';
import {valid,type Page,type Workspace} from '@/lib/workspace';

export function ZipImport({file,workspace,onImport,onCancel}:{file:File;workspace:Workspace;onImport:(pages:Page[])=>void;onCancel:()=>void}){
 const [plan,setPlan]=useState<ImportPlan|null>(null),[error,setError]=useState(''),[excluded,setExcluded]=useState<Set<string>>(new Set());
 useEffect(()=>{
  let canceled=false;setPlan(null);setError('');setExcluded(new Set());
  void(async()=>{
   try{
    if(file.size>ZIP_LIMIT)throw Error('Lo zip supera 100 MB. Esporta senza immagini e allegati, oppure una parte alla volta.');
    const {files,skipped}=readZip(new Uint8Array(await file.arrayBuffer()));
    const next=planImport(files,skipped);if(!canceled)setPlan(next);
   }catch(e){if(!canceled)setError(e instanceof Error&&!/invalid zip|invalid|unexpected/i.test(e.message)?e.message:'Il file non è uno zip leggibile.');}
  })();
  return()=>{canceled=true;};
 },[file]);
 const existing=useMemo(()=>new Set(workspace.pages.filter(p=>!p.deleted).map(p=>normalizeText(p.title))),[workspace]);
 const rows=useMemo(()=>{
  if(!plan)return [];const depth=new Map<string,number>([[plan.rootId,-1]]);
  return plan.pages.slice(1).map(page=>{const level=(depth.get(page.parent!)??-1)+1;depth.set(page.id,level);return {page,level,duplicate:existing.has(normalizeText(page.title)),size:JSON.stringify(page).length};});
 },[plan,existing]);
 const selected=useMemo(()=>plan?selectPages(plan,excluded):[],[plan,excluded]);
 const space=useMemo(()=>plan?workspaceSpace(workspace,selected):null,[plan,workspace,selected]);
 if(error)return <><h2>Importazione non riuscita</h2><p className="cloud-error" role="alert">{error}</p><button className="outline-button" onClick={onCancel}>Chiudi</button></>;
 if(!plan||!space)return <><h2>Sto leggendo lo zip…</h2><p className="muted">{file.name}</p></>;
 const count=selected.length-1,duplicates=rows.filter(row=>row.duplicate);
 // Spuntare o togliere una pagina vale anche per le sue sottopagine.
 function toggle(index:number){
  const include=excluded.has(rows[index].page.id),next=new Set(excluded);
  for(let i=index;i<rows.length&&(i===index||rows[i].level>rows[index].level);i++)if(include)next.delete(rows[i].page.id);else next.add(rows[i].page.id);
  setExcluded(next);
 }
 function confirm(){
  if(!valid({...workspace,pages:[...workspace.pages,...selected]})){setError('Le pagine preparate non sono valide. Nessuna modifica è stata fatta.');return;}
  onImport(selected);
 }
 const secretPages=[...new Set(plan.secrets.map(s=>s.page))];
 return <><span className="eyebrow">IMPORTAZIONE DA {plan.source.toUpperCase()}</span><h2>{count} pagine da aggiungere</h2>
  <p className="muted">Le pagine vanno dentro «{plan.pages[0].title}». Quelle che hai già non vengono toccate.{plan.skipped?` Immagini e allegati non importati: ${plan.skipped}.`:''}</p>
  {plan.secrets.length>0&&<div className="import-secrets" role="status"><strong>Rimossi {plan.secrets.length} possibili segreti</strong><p>Password, token e chiavi riconosciuti sono sostituiti con «[rimosso: possibile segreto]». Pagine: {secretPages.slice(0,20).join(', ')}{secretPages.length>20?'…':''}</p></div>}
  <p className="muted">Il controllo dei segreti riconosce i formati più comuni: dai comunque un’occhiata alle pagine sensibili.</p>
  {plan.warnings.map(w=><p className="muted" key={w}>{w}</p>)}
  <div className="import-tools"><button className="outline-button" onClick={()=>setExcluded(new Set())}>Seleziona tutto</button><button className="outline-button" onClick={()=>setExcluded(new Set(rows.map(r=>r.page.id)))}>Nessuna</button>{duplicates.length>0&&<button className="outline-button" onClick={()=>setExcluded(new Set([...excluded,...duplicates.map(r=>r.page.id)]))}>Togli le {duplicates.length} con titolo già presente</button>}</div>
  <div className="import-list">{rows.map((row,i)=><label key={row.page.id} style={{paddingLeft:8+Math.min(row.level,6)*16}}><input type="checkbox" checked={!excluded.has(row.page.id)} onChange={()=>toggle(i)}/><span>{row.page.icon} {row.page.title}</span><small>{row.duplicate?'già presente · ':''}{Math.max(1,Math.round(row.size/1000))} KB</small></label>)}</div>
  <p className={space.fits?'muted':'cloud-error'} role={space.fits?undefined:'alert'}>Spazio occupato dopo l’importazione: {space.percent}%.{space.fits?'':' È troppo: togli qualche pagina, per esempio le più pesanti.'}</p>
  <div className="auth-buttons"><button className="outline-button" onClick={onCancel}>Annulla</button><button className="dark-button" disabled={!count||!space.fits} onClick={confirm}>Importa {count} pagine</button></div></>;
}
