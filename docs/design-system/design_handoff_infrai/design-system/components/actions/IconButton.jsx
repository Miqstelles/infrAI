import React from 'react';
function Icon({name,size}){return React.createElement('i',{className:'icon-'+name,'aria-hidden':true,style:{fontSize:size||16,lineHeight:1,display:'inline-flex'}});}

const SZ={sm:32,md:40,lg:48};
export function IconButton({icon,label,variant='ghost',size='md',disabled=false,onClick,style}){
  const [h,setH]=React.useState(false);
  const d=SZ[size]||40;
  const bg=variant==='primary'?(h?'var(--brand-hover)':'var(--brand)'):variant==='secondary'?(h?'var(--sand-50)':'var(--surface-card)'):(h?'var(--sand-100)':'transparent');
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}
      onMouseEnter={()=>setH(true)} onMouseLeave={()=>setH(false)}
      style={{width:d,height:d,display:'inline-flex',alignItems:'center',justifyContent:'center',flex:'none',borderRadius:'var(--radius-md)',
        background:bg,color:variant==='primary'?'#fff':'var(--text-secondary)',border:variant==='secondary'?'1px solid var(--border-default)':'1px solid transparent',
        cursor:disabled?'not-allowed':'pointer',opacity:disabled?0.45:1,transition:'background var(--duration-fast)',...style}}>
      <Icon name={icon} size={d*0.45}/>
    </button>);
}
