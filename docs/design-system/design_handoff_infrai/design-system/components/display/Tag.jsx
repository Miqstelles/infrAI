import React from 'react';
function Icon({name,size}){return React.createElement('i',{className:'icon-'+name,'aria-hidden':true,style:{fontSize:size||16,lineHeight:1,display:'inline-flex'}});}

export function Tag({icon,children,onRemove,selected=false,onClick,style}){
  const [h,setH]=React.useState(false);
  return (
    <span onClick={onClick} onMouseEnter={()=>setH(true)} onMouseLeave={()=>setH(false)}
      style={{display:'inline-flex',alignItems:'center',gap:6,height:28,padding:onRemove?'0 6px 0 10px':'0 10px',borderRadius:'var(--radius-sm)',
        background:selected?'var(--brand-subtle)':h&&onClick?'var(--sand-50)':'var(--surface-card)',border:'1px solid '+(selected?'var(--brand)':'var(--border-default)'),
        color:selected?'var(--terra-700)':'var(--text-primary)',fontSize:13,fontWeight:500,cursor:onClick?'pointer':'default',whiteSpace:'nowrap',...style}}>
      {icon&&<Icon name={icon} size={14}/>}
      {children}
      {onRemove&&<span role="button" aria-label="Remover" onClick={e=>{e.stopPropagation();onRemove();}} style={{display:'inline-flex',color:'var(--text-muted)',cursor:'pointer',padding:2}}><Icon name="x" size={12}/></span>}
    </span>);
}
