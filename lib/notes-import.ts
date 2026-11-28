// Trasforma lo zip di Notion ("Markdown e CSV") o di un vault Obsidian in pagine, nel browser.
import {unzipSync} from 'fflate';
import {parseMarkdown} from './markdown';
import {redactSecrets,secretLabel,REDACTED} from './secrets';
import {uid,type Block,type Page,type Workspace} from './workspace';

export const ZIP_LIMIT=100_000_000;
const TEXT_LIMIT=20_000_000;
export type ZipFile={path:string;bytes:Uint8Array};
export type ImportSource='Notion'|'Obsidian'|'Markdown';
export type ImportPlan={source:ImportSource;rootId:string;pages:Page[];skipped:number;secrets:{page:string;kind:string}[];warnings:string[]};

const decoder=new TextDecoder('utf-8');
// Alcuni programmi salvano i nomi in UTF-8 senza dichiararlo nello zip.
function fixName(name:string){
 if([...name].some(c=>c.charCodeAt(0)>255))return name;
 try{return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(name,c=>c.charCodeAt(0)));}catch{return name;}
}
export function readZip(data:Uint8Array){
 const files:ZipFile[]=[];let skipped=0,total=0;
 function open(bytes:Uint8Array,depth:number){
  const entries=unzipSync(bytes,{filter:file=>{
   const name=fixName(file.name);
   if(name.endsWith('/')||/(^|\/)(\.[^/]*|__MACOSX)(\/|$)/.test(name))return false;
   if(!/\.(md|markdown|csv|zip)$/i.test(name)){skipped++;return false;}
   total+=file.originalSize;
   if(total>(depth?TEXT_LIMIT+ZIP_LIMIT:ZIP_LIMIT))throw Error('Lo zip contiene troppi dati. Esporta senza immagini e allegati, oppure una parte alla volta.');
   return true;
  }});
  for(const [raw,content] of Object.entries(entries)){
   const path=fixName(raw).replace(/\\/g,'/');
   if(/\.zip$/i.test(path)){if(depth<2)open(content,depth+1);else skipped++;}
   else files.push({path,bytes:content});
  }
 }
 open(data,0);
 if(files.reduce((sum,file)=>sum+file.bytes.length,0)>TEXT_LIMIT)throw Error('I testi superano 20 MB: esporta una parte alla volta.');
 return {files,skipped};
}

const NOTION_ID=/[ _-]+([0-9a-f]{32})$/i;
const stem=(name:string)=>name.replace(/\.(md|markdown|csv)$/i,'').replace(/_all$/,'');
const clean=(name:string)=>name.replace(NOTION_ID,'').trim();

export function parseCsv(text:string){
 const rows:string[][]=[];let row:string[]=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c!=='"')cell+=c;else if(text[i+1]==='"'){cell+='"';i++;}else quoted=false;}
  else if(c==='"'&&!cell)quoted=true;
  else if(c===','){row.push(cell);cell='';}
  else if(c==='\n'){row.push(cell.replace(/\r$/,''));rows.push(row);row=[];cell='';}
  else cell+=c;
 }
 if(cell||row.length){row.push(cell.replace(/\r$/,''));rows.push(row);}
 return rows.filter(r=>r.some(value=>value.trim()));
}
function csvBlocks(text:string){
 const [header=[],...rows]=parseCsv(text.replace(/^﻿/,''));let removed=0;
 const lines=rows.map(row=>header.map((name,i)=>{
  let value=(row[i]||'').trim();if(!value)return '';
  if(secretLabel.test(name)){value=REDACTED;removed++;}
  return i?`${name}: ${value}`:value;
 }).filter(Boolean).join(' · '));
 const blocks:Block[]=[];
 if(header.length)blocks.push({id:uid(),type:'text',text:'Colonne: '+header.join(', ')});
 for(const line of lines){
  const safe=redactSecrets(line);removed+=safe.found.length;
  for(let i=0;i<safe.text.length;i+=49000)blocks.push({id:uid(),type:'bullet',text:safe.text.slice(i,i+49000)});
 }
 return {blocks,removed};
}

// Divide i documenti lunghi su righe vuote, senza spezzare i blocchi di codice.
function chunks(text:string,size:number){
 const out:string[]=[];let current:string[]=[],length=0,fence='';
 for(const line of text.split('\n')){
  const mark=/^\s*(`{3,}|~{3,})/.exec(line)?.[1];
  if(mark){if(!fence)fence=mark;else if(mark.startsWith(fence))fence='';}
  current.push(line);length+=line.length+1;
  if(!fence&&length>=size&&(!line.trim()||length>=size*2)){out.push(current.join('\n'));current=[];length=0;}
 }
 if(current.length)out.push(current.join('\n'));
 return out;
}
function markdownParts(text:string,title:string,extractTitle:boolean,size=100_000):{blocks:Block[];warnings:string[]}[]{
 return chunks(text,size).flatMap((part,index)=>{
  try{const parsed=parseMarkdown(part,{title,extractTitle:extractTitle&&index===0});return [{blocks:parsed.blocks,warnings:parsed.warnings}];}
  catch{
   if(size>2000&&part.length>2000)return markdownParts(part,title,extractTitle&&index===0,Math.floor(Math.min(size,part.length)/2));
   const blocks:Block[]=[];for(let i=0;i<part.length;i+=49000)blocks.push({id:uid(),type:'code',language:'markdown',text:part.slice(i,i+49000)});
   return [{blocks,warnings:['Alcuni tratti molto lunghi sono conservati come codice Markdown.']}];
  }
 });
}
// I collegamenti tra file dello zip non funzionano fuori dall'esportazione: resta il testo.
const localLinks=(text:string)=>text.replace(/(?<!!)\[([^\]\n]*)\]\((?![a-z][a-z0-9+.-]*:)(?:[^()\n]|\([^()\n]*\))*?\.(?:md|csv)(?:#[^)\n]*)?\)/gi,'$1');

type Node={name:string;id?:string;md?:ZipFile;csv?:ZipFile;children:Node[]};
export function planImport(files:ZipFile[],skipped=0,today=new Date()):ImportPlan{
 if(!files.length)throw Error('Nello zip non ci sono file Markdown o CSV.');
 const source:ImportSource=files.some(f=>NOTION_ID.test(stem(f.path.split('/').pop()!)))?'Notion':files.every(f=>/\.(md|markdown)$/i.test(f.path))?'Obsidian':'Markdown';
 const root:Node={name:'',children:[]};
 function child(parent:Node,name:string,id:string|undefined,free:(node:Node)=>boolean){
  const same=parent.children.filter(node=>node.name===name&&(!id||!node.id||node.id===id));
  let node=same.find(node=>id&&node.id===id&&free(node))||same.find(free);
  if(!node){node={name,children:[]};parent.children.push(node);}
  if(id)node.id=id;return node;
 }
 // Prima le pagine (dall'alto), poi i CSV: così le cartelle si agganciano alla pagina omonima.
 const ordered=[...files].sort((a,b)=>a.path.split('/').length-b.path.split('/').length||Number(/\.csv$/i.test(a.path))-Number(/\.csv$/i.test(b.path))||a.path.localeCompare(b.path,'it'));
 for(const file of ordered){
  const parts=file.path.split('/').filter(part=>part&&part!=='.'&&part!=='..'),filename=parts.pop()!;
  let parent=root;
  for(const folder of parts){const id=NOTION_ID.exec(folder)?.[1];parent=child(parent,clean(folder),id,()=>true);}
  const base=stem(filename),id=NOTION_ID.exec(base)?.[1],csv=/\.csv$/i.test(filename);
  const node=child(parent,clean(base),id,node=>csv?!node.csv||node.id===id:!node.md);
  if(!csv)node.md=file;else if(!node.csv||/_all\.csv$/i.test(filename))node.csv=file;
 }
 // La cartella che racchiude tutto lo zip non aggiunge informazioni.
 let top=root.children;
 while(top.length===1&&!top[0].md&&!top[0].csv&&top[0].children.length)top=top[0].children;

 const pages:Page[]=[],secrets:ImportPlan['secrets']=[],warnings=new Set<string>(),now=today.getTime();
 function add(title:string,icon:string,parent:string|null,blocks:Block[]){
  const page:Page={id:uid(),title:title.slice(0,300),icon,parent,favorite:false,deleted:false,updated:now,blocks};pages.push(page);return page;
 }
 const rootId=add(`Importazione ${source} ${today.toLocaleDateString('it-IT')}`,'📦',null,[]).id;
 function build(node:Node,parent:string){
  const found:string[]=[];
  const safeTitle=(text:string)=>{const safe=redactSecrets(text);found.push(...safe.found);return safe.text;};
  let title=node.name||'Senza titolo',parts:{blocks:Block[];warnings:string[]}[]=[];
  if(node.md){
   let text=decoder.decode(node.md.bytes).replace(/^﻿/,'').replace(/\r\n?/g,'\n');
   const safe=redactSecrets(text);found.push(...safe.found);text=localLinks(safe.text);
   const front=/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);if(front)text=text.slice(front[0].length);
   // Notion scrive il titolo completo nella prima riga; Obsidian usa il nome del file.
   const heading=/^\s*# (.+)/.exec(text)?.[1].replace(/[*_`]/g,'').trim();
   if(source==='Notion'&&heading)title=heading;
   parts=markdownParts(text,title,source==='Notion'||heading===title);
   if(front){if(!parts.length)parts=[{blocks:[],warnings:[]}];parts[0].blocks.unshift({id:uid(),type:'code',language:'yaml',text:front[1].slice(0,49000)});}
  }
  title=safeTitle(title);
  const table=node.csv?csvBlocks(decoder.decode(node.csv.bytes)):undefined;
  if(table){
   for(let i=0;i<table.removed;i++)found.push('valore in tabella');
   for(let i=0;i<table.blocks.length;i+=900){
    const blocks=table.blocks.slice(i,i+900);
    if(i===0&&parts.length&&parts[parts.length-1].blocks.length+blocks.length<=900)parts[parts.length-1].blocks.push(...blocks);else parts.push({blocks,warnings:[]});
   }
  }
  const page=add(title,node.md?'📄':node.csv?'🗂️':'📁',parent,parts[0]?.blocks||[]);
  for(const part of parts)for(const warning of part.warnings)warnings.add(warning);
  for(const kind of found)secrets.push({page:title,kind});
  parts.slice(1).forEach((part,i)=>add(`${title.slice(0,280)} (parte ${i+2})`,'📄',page.id,part.blocks));
  for(const item of node.children)build(item,page.id);
 }
 for(const node of [...top].sort((a,b)=>a.name.localeCompare(b.name,'it',{numeric:true})))build(node,rootId);
 return {source,rootId,pages,skipped,secrets,warnings:[...warnings]};
}

// Tiene le pagine scelte; i figli di una pagina esclusa risalgono al primo antenato incluso.
export function selectPages(plan:ImportPlan,excluded:ReadonlySet<string>){
 const all=new Map(plan.pages.map(page=>[page.id,page]));
 return plan.pages.filter(page=>page.id===plan.rootId||!excluded.has(page.id)).map(page=>{
  let parent=page.parent;while(parent&&parent!==plan.rootId&&excluded.has(parent))parent=all.get(parent)!.parent;
  return {...page,parent};
 });
}

// Limiti del cloud: 2.000.000 caratteri nell'app, 2.100.000 byte nel database
// (che aggiunge uno spazio dopo ogni ":" e ","), 4.200.000 byte per salvataggio (bozza + base).
function separators(value:unknown):number{
 if(Array.isArray(value))return value.reduce((sum:number,item)=>sum+separators(item),Math.max(0,value.length-1));
 if(value&&typeof value==='object'){const items=Object.values(value);return items.reduce((sum:number,item)=>sum+separators(item),items.length+Math.max(0,items.length-1));}
 return 0;
}
export function workspaceSpace(current:Workspace,added:Page[]){
 const next={...current,pages:[...current.pages,...added.map(page=>({...page,revision:1}))]};
 const size=(workspace:Workspace)=>new TextEncoder().encode(JSON.stringify(workspace)).length;
 const bytes=size(next),extra=separators(next);
 const used=Math.max(JSON.stringify(next).length/2_000_000,(bytes+extra)/2_100_000,(bytes+size(current)+1000)/4_200_000);
 return {percent:Math.ceil(used*100),fits:used<=0.99&&next.pages.length<=10000};
}
