import {test,expect} from '@playwright/test';
import {strToU8,zipSync} from 'fflate';
import {mockCloud} from './helpers/cloud';

test('importa uno zip con anteprima, toglie le password e salva nel cloud',async({page})=>{
 const cloud=await mockCloud(page);
 await page.setViewportSize({width:390,height:844});
 const zip=zipSync({'Vault/Cartella/Nota importata.md':strToU8('## Titolo\n\nPassword: Segreta!42\n'),'Vault/Esclusa.md':strToU8('no')});
 await page.locator('input[type=file]').setInputFiles({name:'vault.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
 await expect(page.getByRole('heading',{name:'3 pagine da aggiungere'})).toBeVisible();
 await expect(page.getByText('Rimossi 1 possibili segreti')).toBeVisible();
 await page.getByRole('checkbox',{name:/Esclusa/}).uncheck();
 await page.screenshot({path:'test-results/importazione.png'});
 await page.getByRole('button',{name:'Importa 2 pagine'}).click();
 await expect(page.getByRole('textbox',{name:'Titolo della pagina'})).toHaveValue(/Importazione Obsidian/);
 await expect.poll(()=>cloud.workspace.pages.some(p=>p.title==='Nota importata')).toBe(true);
 const saved=JSON.stringify(cloud.workspace);
 expect(saved).not.toContain('Segreta!42');expect(saved).not.toContain('Esclusa');
});
