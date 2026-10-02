import React from 'react';
export function Tabs({items=[],value,onChange,variant='underline',style}){
  const pill=variant==='pill';
  return (
    <div role="tablist" style={{display:'flex',gap:pill?4:20,borderBottom:pill?'none':'1px solid var(--border-default)',
      ...(pill?{padding:4,background:'var(--surface-sunken)',borderRadius:'var(--radius-md)',width:'fit-content'}:{}),...style}}>
      {items.map(it=>{const on=it.id===value;return (
        <button key={it.id} role="tab" aria-selected={on} type="button" onClick={()=>onChange&&onChange(it.id)}
          style={{display:'inline-flex',alignItems:'center',gap:6,border:'none',cursor:'pointer',fontFamily:'var(--font-body)',fontSize:14,fontWeight:on?600:500,
            color:on?'var(--text-primary)':'var(--text-secondary)',
            ...(pill?{height:32,padding:'0 12px',borderRadius:'var(--radius-sm)',background:on?'var(--surface-card)':'transparent',boxShadow:on?'var(--shadow-xs)':'none'}
              :{height:40,padding:0,background:'transparent',marginBottom:-1,borderBottom:'2px solid '+(on?'var(--brand)':'transparent')})}}>
          {it.label}
          {it.count!=null&&<span style={{fontSize:11,fontWeight:600,padding:'2px 6px',borderRadius:999,background:on?'var(--brand-subtle)':'var(--sand-100)',color:on?'var(--terra-700)':'var(--text-muted)'}}>{it.count}</span>}
        </button>);})}
    </div>);
}
