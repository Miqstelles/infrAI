import React from 'react';
function Icon({name,size}){return React.createElement('i',{className:'icon-'+name,'aria-hidden':true,style:{fontSize:size||16,lineHeight:1,display:'inline-flex'}});}

export function Checkbox({checked,defaultChecked=false,onChange,label,description,disabled=false,style}){
  const [inner,setInner]=React.useState(defaultChecked);
  const on=checked!==undefined?checked:inner;
  const toggle=()=>{if(disabled)return;setInner(!on);onChange&&onChange(!on);};
  return (
    <label onClick={e=>{e.preventDefault();toggle();}} style={{display:'flex',gap:10,alignItems:'flex-start',cursor:disabled?'not-allowed':'pointer',opacity:disabled?0.5:1,...style}}>
      <span style={{width:18,height:18,marginTop:2,flex:'none',borderRadius:5,display:'inline-flex',alignItems:'center',justifyContent:'center',
        background:on?'var(--brand)':'var(--surface-card)',border:'1.5px solid '+(on?'var(--brand)':'var(--border-strong)'),color:'#fff',transition:'background var(--duration-fast)'}}>
        {on&&<Icon name="check" size={12}/>}
      </span>
      {(label||description)&&<span style={{display:'flex',flexDirection:'column',gap:2}}>
        {label&&<span style={{fontSize:14,fontWeight:500,color:'var(--text-primary)'}}>{label}</span>}
        {description&&<span style={{fontSize:13,color:'var(--text-secondary)'}}>{description}</span>}
      </span>}
    </label>);
}
