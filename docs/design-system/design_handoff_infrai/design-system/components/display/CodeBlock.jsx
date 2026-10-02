import React from 'react';
function Icon({name,size}){return React.createElement('i',{className:'icon-'+name,'aria-hidden':true,style:{fontSize:size||16,lineHeight:1,display:'inline-flex'}});}

function hl(line){
  const t=line.trim();
  if(t.startsWith('#')||t.startsWith('//'))return <span style={{color:'var(--code-comment)'}}>{line}</span>;
  const parts=line.split(/("[^"]*")/g);
  return parts.map((p,i)=>p.startsWith('"')?<span key={i} style={{color:'var(--code-string)'}}>{p}</span>
    :<span key={i}>{p.split(/\b(resource|provider|variable|output|module|terraform|data)\b/g).map((q,j)=>j%2?<span key={j} style={{color:'var(--code-key)'}}>{q}</span>:q)}</span>);
}
export function CodeBlock({code='',filename,language='hcl',copyable=true,maxHeight,style}){
  const [ok,setOk]=React.useState(false);
  const copy=()=>{try{navigator.clipboard.writeText(code);}catch(e){}setOk(true);setTimeout(()=>setOk(false),1400);};
  return (
    <div style={{background:'var(--code-bg)',borderRadius:'var(--radius-lg)',overflow:'hidden',display:'flex',flexDirection:'column',...style}}>
      {(filename||copyable)&&<div style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'8px 8px 8px 16px',borderBottom:'1px solid rgba(255,255,255,.08)'}}>
        <span style={{fontFamily:'var(--font-mono)',fontSize:12,color:'var(--code-comment)',display:'inline-flex',gap:8,alignItems:'center'}}><Icon name="file-code" size={14}/>{filename||language}</span>
        {copyable&&<button type="button" onClick={copy} style={{display:'inline-flex',alignItems:'center',gap:6,height:28,padding:'0 10px',borderRadius:6,border:'none',background:'rgba(255,255,255,.06)',color:'var(--code-fg)',fontFamily:'var(--font-body)',fontSize:12,cursor:'pointer'}}>
          <Icon name={ok?'check':'copy'} size={13}/>{ok?'Copiado':'Copiar'}</button>}
      </div>}
      <pre style={{margin:0,padding:16,fontFamily:'var(--font-mono)',fontSize:13,lineHeight:1.65,color:'var(--code-fg)',overflow:'auto',maxHeight}}>
        {code.split('\n').map((l,i)=><div key={i} style={{display:'flex',gap:16}}><span style={{color:'var(--code-comment)',userSelect:'none',minWidth:18,textAlign:'right'}}>{i+1}</span><span>{hl(l)}</span></div>)}
      </pre>
    </div>);
}
