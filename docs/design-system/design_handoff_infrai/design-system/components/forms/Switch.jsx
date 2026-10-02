import React from 'react';
export function Switch({checked,defaultChecked=false,onChange,label,disabled=false,style}){
  const [inner,setInner]=React.useState(defaultChecked);
  const on=checked!==undefined?checked:inner;
  const t=()=>{if(disabled)return;setInner(!on);onChange&&onChange(!on);};
  return (
    <label onClick={e=>{e.preventDefault();t();}} style={{display:'inline-flex',alignItems:'center',gap:10,cursor:disabled?'not-allowed':'pointer',opacity:disabled?0.5:1,...style}}>
      <span style={{width:36,height:20,borderRadius:999,padding:2,flex:'none',background:on?'var(--brand)':'var(--sand-300)',transition:'background var(--duration-base)',display:'inline-flex'}}>
        <span style={{width:16,height:16,borderRadius:'50%',background:'#fff',boxShadow:'var(--shadow-sm)',transform:on?'translateX(16px)':'none',transition:'transform var(--duration-base) var(--ease-out)'}}/>
      </span>
      {label&&<span style={{fontSize:14,color:'var(--text-primary)'}}>{label}</span>}
    </label>);
}
