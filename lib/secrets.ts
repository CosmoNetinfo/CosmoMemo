// Riconosce password, token e chiavi nel testo importato e li toglie prima del salvataggio.
// È un controllo per modelli noti: riduce il rischio, non garantisce di trovare tutto.
export const REDACTED='[rimosso: possibile segreto]';

const tokens:[string,RegExp][]=[
 ['chiave privata',/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g],
 ['token GitHub',/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g],
 ['chiave API',/\b(?:sk-[A-Za-z0-9_-]{16,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|sb[ps]_[A-Za-z0-9_]{20,}|sb_secret_[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{30,}|gsk_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|ntn_[A-Za-z0-9]{20,}|secret_[A-Za-z0-9]{30,})/g],
 ['token Telegram',/\b\d{8,10}:[A-Za-z0-9_-]{35}/g],
 ['token di accesso',/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
 ['token di accesso',/(?<=\bBearer\s+)(?=[A-Za-z0-9._~+/-]*\d)[A-Za-z0-9._~+/-]{16,}=*/gi],
 ['indirizzo con password',/(?<=\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@"'<>]*:)[^\s/@"'<>]+(?=@)/gi],
 ['token in un indirizzo',/(?<=[?&](?:token|key|api_?key|secret|password|access_token|auth)=)[^&\s"'<>)\]]{8,}/gi],
 ['password applicazione',/\b(?=(?:[A-Za-z0-9]{4} ){0,5}[A-Za-z]*\d)(?:[A-Za-z0-9]{4} ){5}[A-Za-z0-9]{4}\b/g],
];
const word='(?:password|passwd|pwd|passphrase|parola d[\'’]ordine|token|api[ _-]?key|chiave(?: segreta)? api|chiave segreta|client[ _-]?secret|secret|auth[ _-]?code|codice (?:di )?autorizzazione|codice (?:di )?recupero|recovery code|pin|[A-Z][A-Z0-9_]*(?:_TOKEN|_KEY|_SECRET|_PASSWORD))';
// Etichetta seguita da ":" o "=" e da un valore sulla stessa riga.
const assignment=new RegExp(`(?<![A-Za-zÀ-ÿ])(${word})(?![A-Za-zÀ-ÿ])([^:=\\n|]{0,40}?(?::(?!\\/\\/)|=))([ \\t*_\`"']*)(\\S[^\\n]*)`,'i');
const labelOnly=new RegExp(`(?<![A-Za-zÀ-ÿ])${word}(?![A-Za-zÀ-ÿ])[^:=\\n|]{0,40}?[:=]?[ \\t*_\`]*$`,'i');
export const secretLabel=new RegExp(`(?<![A-Za-zÀ-ÿ])${word}(?![A-Za-zÀ-ÿ])`,'i');
// Un valore "da segreto": una sola parola con cifre o simboli, non una frase normale.
function looksSecret(value:string){const v=value.replace(/^[\s*_`"']+|[\s*_`"'.,;]+$/g,'');return v.length>=4&&!/\s/.test(v)&&/[\d!@#$%^&*+=?~]|[a-z][A-Z]/.test(v)&&!/^https?:\/\//i.test(v)&&v!==REDACTED;}

export function redactSecrets(source:string){
 const found:string[]=[];
 let text=source;
 for(const [kind,pattern] of tokens)text=text.replace(pattern,()=>{found.push(kind);return REDACTED;});
 const lines=text.split('\n');
 let waiting=0,column:number[]=[];
 for(let i=0;i<lines.length;i++){
  const line=lines[i],trimmed=line.trim();
  if(trimmed.startsWith('|')){
   const cells=line.split('|');
   if(!column.length&&/^\s*\|[\s:|-]+\|?\s*$/.test(lines[i+1]||'')){column=cells.flatMap((cell,index)=>secretLabel.test(cell)?[index]:[]);if(column.length)continue;}
   const label=cells.findIndex(cell=>secretLabel.test(cell));
   const targets=new Set(column);
   if(label>=0&&cells[label].trim().length<=60)for(let j=label+1;j<cells.length;j++)if(looksSecret(cells[j]))targets.add(j);
   let changed=false;
   for(const j of targets)if(cells[j]?.trim()&&!/^[\s:-]+$/.test(cells[j])&&!cells[j].includes(REDACTED)){cells[j]=' '+REDACTED+' ';changed=true;found.push('valore in tabella');}
   if(changed)lines[i]=cells.join('|');
   continue;
  }
  column=[];
  const match=assignment.exec(line);
  if(match){
   const [,label,separator,opening,value]=match;
   // Dopo "password:" si toglie tutto; dopo etichette generiche solo ciò che sembra un segreto.
   const strict=/^(?:password|passwd|pwd|passphrase|auth[ _-]?code|pin)$/i.test(label)||/_(?:TOKEN|KEY|SECRET|PASSWORD)$/.test(label);
   if(!value.startsWith(REDACTED)&&(strict||looksSecret(value))){
    lines[i]=line.slice(0,match.index)+label+separator+opening+REDACTED;found.push(label.toLowerCase());
   }
   waiting=0;continue;
  }
  if(labelOnly.test(trimmed)&&trimmed.length<=80){waiting=3;continue;}
  if(waiting&&trimmed&&!trimmed.startsWith('```')){
   const value=trimmed.replace(/^(?:[-*+>]|\d+\.)\s+/,'');
   if(looksSecret(value)){lines[i]=line.replace(value,()=>REDACTED);found.push('valore sotto un’etichetta');}
   waiting=0;
  }else if(waiting)waiting--;
 }
 return {text:lines.join('\n'),found};
}
