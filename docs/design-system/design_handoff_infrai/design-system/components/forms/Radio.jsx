import React from 'react';
export function Radio({checked=false,onChange,label,description,disabled=false,card=false,style}){
  const [h,setH]=React.useState(false);
  return (
    <label onClick={e=>{e.preventDefault();if(!disabled&&onChange)onChange(true);}} onMouseEnter={()=>setH(true)} onMouseLeave={()=>setH(false)}
      style={{display:'flex',gap:10,alignItems:'flex-start',cursor:disabled?'not-allowed':'pointer',opacity:disabled?0.5:1,
        ...(card?{padding:14,borderRadius:'var(--radius-lg)',background:checked?'var(--brand-subtle)':'var(--surface-card)',
          border:'1px solid '+(checked?'var(--brand)':h?'var(--border-strong)':'var(--border-default)'),transition:'border-color var(--duration-fast)'}:{}),...style}}>
      <span style={{width:18,height:18,marginTop:2,flex:'none',borderRadius:'50%',display:'inline-flex',alignItems:'center',justifyContent:'center',
        background:'var(--surface-card)',border:'1.5px solid '+(checked?'var(--brand)':'var(--border-strong)')}}>
        {checked&&<span style={{width:8,height:8,borderRadius:'50%',background:'var(--brand)'}}/>}
      </span>
      <span style={{display:'flex',flexDirection:'column',gap:2}}>
        {label&&<span style={{fontSize:14,fontWeight:card?600:500,color:'var(--text-primary)'}}>{label}</span>}
        {description&&<span style={{fontSize:13,color:'var(--text-secondary)',lineHeight:1.45}}>{description}</span>}
      </span>
    </label>);
}
