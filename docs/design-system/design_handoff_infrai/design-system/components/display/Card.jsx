import React from 'react';
export function Card({title,subtitle,actions,children,padding=20,interactive=false,selected=false,onClick,style}){
  const [h,setH]=React.useState(false);
  return (
    <div onClick={onClick} onMouseEnter={()=>setH(true)} onMouseLeave={()=>setH(false)}
      style={{background:'var(--surface-card)',borderRadius:'var(--radius-lg)',border:'1px solid '+(selected?'var(--brand)':interactive&&h?'var(--border-strong)':'var(--border-default)'),
        boxShadow:selected?'0 0 0 3px rgba(200,85,61,.14)':interactive&&h?'var(--shadow-md)':'var(--shadow-xs)',cursor:interactive?'pointer':'default',
        transition:'box-shadow var(--duration-base), border-color var(--duration-base)',display:'flex',flexDirection:'column',...style}}>
      {(title||actions)&&<div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:12,padding:padding+'px '+padding+'px 0'}}>
        <div style={{display:'flex',flexDirection:'column',gap:4,minWidth:0}}>
          {title&&<div style={{fontFamily:'var(--font-display)',fontSize:16,fontWeight:600,letterSpacing:'-0.015em'}}>{title}</div>}
          {subtitle&&<div style={{fontSize:13,color:'var(--text-secondary)'}}>{subtitle}</div>}
        </div>
        {actions&&<div style={{display:'flex',gap:4,flex:'none'}}>{actions}</div>}
      </div>}
      <div style={{padding:padding}}>{children}</div>
    </div>);
}
