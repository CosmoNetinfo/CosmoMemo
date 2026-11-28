import test from 'node:test';
import assert from 'node:assert/strict';
import {strToU8,zipSync} from 'fflate';
import {planImport,readZip,selectPages,workspaceSpace} from '../lib/notes-import';
import {redactSecrets,REDACTED} from '../lib/secrets';
import {initial,valid} from '../lib/workspace';

const id=(c:string)=>c.repeat(32);
const plan=(entries:Record<string,string>)=>{const packed=zipSync(Object.fromEntries(Object.entries(entries).map(([k,v])=>[k,strToU8(v)])));const {files,skipped}=readZip(packed);return planImport(files,skipped);};

test('zip di Notion: gerarchia, titoli, database CSV e zip annidato',()=>{
 const inner=zipSync({
  [`CosmoNet ${id('a')}.md`]:strToU8(`# CosmoNet — Memoria: tutto\n\nTesto con [figlia](CosmoNet%20${id('a')}/Figlia%20${id('b')}.md) e [sito](https://cosmonet.info/a.md).\n`),
  [`CosmoNet ${id('a')}/Figlia ${id('b')}.md`]:strToU8('# Figlia\n\n- [x] fatto\n'),
  [`CosmoNet ${id('a')}/Idee ${id('c')}.csv`]:strToU8('Nome,Stato\nPrima,Bozza\n'),
  [`CosmoNet ${id('a')}/Idee ${id('c')}_all.csv`]:strToU8('﻿Nome,Stato,Password\n"Prima, idea",Bozza,abc\nSeconda,"su\ndue righe",\n'),
  [`CosmoNet ${id('a')}/Idee/Prima idea ${id('d')}.md`]:strToU8('# Prima idea\n\nDettagli\n'),
  [`CosmoNet ${id('a')}/foto.png`]:strToU8('x'),
 });
 const {files,skipped}=readZip(zipSync({'Export-Part-1.zip':inner}));
 const result=planImport(files,skipped);
 assert.equal(result.source,'Notion');assert.equal(result.skipped,1);
 const by=(title:string)=>result.pages.find(p=>p.title===title)!;
 const top=by('CosmoNet — Memoria: tutto');assert.equal(top.parent,result.rootId);
 assert.equal(by('Figlia').parent,top.id);assert.equal(by('Idee').parent,top.id);assert.equal(by('Prima idea').parent,by('Idee').id);
 assert.equal(top.blocks[0].text,'Testo con figlia e [sito](https://cosmonet.info/a.md).');
 const table=by('Idee').blocks.map(b=>b.text);
 assert.deepEqual(table,['Colonne: Nome, Stato, Password',`Prima, idea · Stato: Bozza · Password: ${REDACTED}`,'Seconda · Stato: su\ndue righe']);
 assert.equal(result.pages.length,5);
 assert(valid({...initial,pages:[...initial.pages,...result.pages]}));
});

test('vault Obsidian: cartelle, accenti, frontmatter e cartella nascosta',()=>{
 const result=plan({'Vault/.obsidian/app.json':'{}','Vault/.trash/vecchia.md':'no','Vault/01 Core/Perché sì.md':'---\ntags: [a]\n---\n# Altro titolo\n\nVedi [[Nota]]\n','Vault/Indice.md':'# Indice\n\ntesto'});
 assert.equal(result.source,'Obsidian');
 assert.deepEqual(result.pages.map(p=>p.title).slice(1),['01 Core','Perché sì','Indice']);
 const note=result.pages[2];assert.equal(note.parent,result.pages[1].id);
 assert.deepEqual(note.blocks.map(b=>b.type),['code','h1','text']);assert.match(note.blocks[2].text,/\[\[Nota\]\]/);
 assert.deepEqual(result.pages[3].blocks.map(b=>b.text),['testo']);
});

test('i documenti oltre 1000 blocchi vengono divisi senza perdere righe',()=>{
 const text=Array.from({length:2600},(_,i)=>`- riga ${i}`).join('\n\n');
 const result=plan({'Log.md':text});
 const parts=result.pages.slice(1);assert(parts.length>1);
 assert(parts.every(p=>p.blocks.length<=1000));
 assert.deepEqual(parts.flatMap(p=>p.blocks.map(b=>b.text)),Array.from({length:2600},(_,i)=>`riga ${i}`));
 assert(parts.slice(1).every(p=>p.parent===parts[0].id));
});

test('rimuove password, token e chiavi senza toccare il testo normale',()=>{
 const secrets=['Zx9!kLmn22','ghp_'+'a1'.repeat(18),'sk-ant-'+'Ab3'.repeat(10),'Qw7#rr_91','s3gretoDB','abcd EF12 gh34 IJ56 kl78 MN90'];
 const source=[`Password: ${secrets[0]}`,`- il token è ${secrets[1]} nel file`,secrets[2],'**AuthCode dominio**',secrets[3],`postgres${"://"}utente:${secrets[4]}@db.example.com/x`,secrets[5],'| Servizio | Password |','|---|---|',`| sito | ${secrets[0]} |`,'```','COSMOMEMO_READ_TOKEN=valore-riservato-123','```'].join('\n');
 const out=redactSecrets(source);
 for(const secret of [...secrets,'valore-riservato-123'])assert(!out.text.includes(secret),secret);
 assert(out.found.length>=8);
 const normal='Il token MCP sta nelle impostazioni di Claude.\nPassword: \nToken: si trova in Obsidian\nVedi https://cosmonet.info/guida?id=2\nAPI key: da generare';
 assert.equal(redactSecrets(normal).text,normal);
 const result=plan({'Accessi.md':`Password: ${secrets[0]}`});
 assert(!JSON.stringify(result).includes(secrets[0]));assert.equal(result.secrets[0].page,'Accessi');
});

test('scelta delle pagine e limite di spazio',()=>{
 const result=plan({'A.md':'a','A/B.md':'b'});
 const [,a,b]=result.pages;
 const chosen=selectPages(result,new Set([a.id]));
 assert.deepEqual(chosen.map(p=>p.id),[result.rootId,b.id]);assert.equal(chosen[1].parent,result.rootId);
 assert(workspaceSpace(initial,chosen).fits);
 const big={...b,blocks:Array.from({length:50},(_,i)=>({id:String(i),type:'text',text:'x'.repeat(45000)}))};
 assert(!workspaceSpace(initial,[big]).fits);
});

test('rifiuta uno zip senza testi',()=>{assert.throws(()=>plan({'a.png':'x'}),/non ci sono/);});
