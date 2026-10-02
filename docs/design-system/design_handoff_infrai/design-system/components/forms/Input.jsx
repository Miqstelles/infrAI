import React from 'react';
function Icon({name,size}){return React.createElement('i',{className:'icon-'+name,'aria-hidden':true,style:{fontSize:size||16,lineHeight:1,display:'inline-flex'}});}
const labelSt={fontSize:13,fontWeight:600,color:'var(--text-primary)'};
const hintSt=(err)=>({fontSize:12,color:err?'var(--danger-fg)':'var(--text-muted)'});

export function Input({label,hint,error,icon,placeholder,value,defaultValue,onChange,type='text',mono=false,multiline=false,rows=4,disabled=false,style}){
  const [f,setF]=React.useState(false);
  const bd=error?'var(--danger)':f?'var(--border-focus)':'var(--border-default)';
  const common={placeholder,value,defaultValue,disabled,onChange:e=>onChange&&onChange(e.target.value,e),onFocus:()=>setF(true),onBlur:()=>setF(false),
    style:{flex:1,minWidth:0,border:'none',outline:'none',background:'transparent',fontFamily:mono?'var(--font-mono)':'var(--font-body)',fontSize:14,color:'var(--text-primary)',resize:'vertical',lineHeight:1.5,padding:multiline?'10px 0':0}};
  return (
    <label style={{display:'flex',flexDirection:'column',gap:6,...style}}>
      {label&&<span style={labelSt}>{label}</span>}
      <span style={{display:'flex',alignItems:multiline?'flex-start':'center',gap:8,minHeight:'var(--control-md)',padding:'0 12px',background:disabled?'var(--surface-sunken)':'var(--surface-card)',
        border:'1px solid '+bd,borderRadius:'var(--radius-md)',boxShadow:f?(error?'0 0 0 3px rgba(180,45,58,.2)':'var(--ring-focus)'):'var(--shadow-xs)',transition:'box-shadow var(--duration-fast), border-color var(--duration-fast)'}}>
        {icon&&<span style={{color:'var(--text-muted)',display:'inline-flex',paddingTop:multiline?12:0}}><Icon name={icon} size={16}/></span>}
        {multiline?<textarea rows={rows} {...common}/>:<input type={type} {...common}/>}
      </span>
      {(error||hint)&&<span style={hintSt(!!error)}>{error||hint}</span>}
    </label>);
}
