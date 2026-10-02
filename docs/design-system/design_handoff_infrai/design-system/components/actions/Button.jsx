import React from 'react';
function Icon({name,size}){return React.createElement('i',{className:'icon-'+name,'aria-hidden':true,style:{fontSize:size||16,lineHeight:1,display:'inline-flex'}});}

const SZ={sm:{h:'var(--control-sm)',px:12,fs:13,ic:14},md:{h:'var(--control-md)',px:16,fs:14,ic:16},lg:{h:'var(--control-lg)',px:20,fs:15,ic:18}};
const V={
  primary:{bg:'var(--brand)',hv:'var(--brand-hover)',fg:'var(--text-on-brand)',bd:'transparent'},
  secondary:{bg:'var(--surface-card)',hv:'var(--sand-50)',fg:'var(--text-primary)',bd:'var(--border-default)'},
  ghost:{bg:'transparent',hv:'var(--sand-100)',fg:'var(--text-primary)',bd:'transparent'},
  dark:{bg:'var(--surface-inverse)',hv:'var(--sand-800)',fg:'var(--text-on-dark)',bd:'transparent'},
  danger:{bg:'var(--danger)',hv:'var(--red-700)',fg:'#FFFFFF',bd:'transparent'}};
export function Button({variant='primary',size='md',iconLeft,iconRight,loading=false,disabled=false,fullWidth=false,children,onClick,type='button',style}){
  const [h,setH]=React.useState(false);const [p,setP]=React.useState(false);
  const v=V[variant]||V.primary,s=SZ[size]||SZ.md,off=disabled||loading;
  return (
    <button type={type} onClick={off?undefined:onClick} disabled={off}
      onMouseEnter={()=>setH(true)} onMouseLeave={()=>{setH(false);setP(false)}} onMouseDown={()=>setP(true)} onMouseUp={()=>setP(false)}
      style={{display:'inline-flex',alignItems:'center',justifyContent:'center',gap:8,height:s.h,padding:'0 '+s.px+'px',width:fullWidth?'100%':undefined,
        fontFamily:'var(--font-body)',fontSize:s.fs,fontWeight:600,letterSpacing:'-0.005em',whiteSpace:'nowrap',
        background:h&&!off?v.hv:v.bg,color:v.fg,border:'1px solid '+v.bd,borderRadius:'var(--radius-md)',
        boxShadow:variant==='secondary'?'var(--shadow-xs)':'none',cursor:off?'not-allowed':'pointer',opacity:disabled?0.45:1,
        transform:p&&!off?'translateY(1px)':'none',transition:'background var(--duration-fast), transform var(--duration-fast)',outline:'none',...style}}>
      {loading?<Icon name="loader-circle" size={s.ic}/>:iconLeft&&<Icon name={iconLeft} size={s.ic}/>}
      {children}
      {iconRight&&!loading&&<Icon name={iconRight} size={s.ic}/>}
    </button>);
}
