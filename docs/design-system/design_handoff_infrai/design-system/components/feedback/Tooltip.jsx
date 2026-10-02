import React from 'react';
export function Tooltip({content,children,side='top',defaultOpen=false}){
  const [o,setO]=React.useState(defaultOpen);
  const pos=side==='bottom'?{top:'calc(100% + 8px)'}:{bottom:'calc(100% + 8px)'};
  return (
    <span onMouseEnter={()=>setO(true)} onMouseLeave={()=>setO(defaultOpen)} style={{position:'relative',display:'inline-flex'}}>
      {children}
      {o&&<span role="tooltip" style={{position:'absolute',left:'50%',transform:'translateX(-50%)',...pos,padding:'6px 10px',borderRadius:'var(--radius-sm)',background:'var(--surface-inverse)',color:'var(--text-on-dark)',
        fontSize:12,fontWeight:500,lineHeight:1.4,whiteSpace:'nowrap',boxShadow:'var(--shadow-md)',pointerEvents:'none',zIndex:50}}>{content}</span>}
    </span>);
}
