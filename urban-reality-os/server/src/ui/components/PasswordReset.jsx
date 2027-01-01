import {useState} from 'react';

export default function PasswordReset(){
  const [message,setMessage]=useState('');
  const [pending,setPending]=useState(false);
  const [done,setDone]=useState(false);
  async function submit(event){
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    if(form.get('password')!==form.get('confirm'))return setMessage('Passwords differ.');
    setPending(true);
    try{
      const response=await fetch((import.meta.env.VITE_BACKEND_URL || '')+'/api/auth/reset-password',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({token:location.pathname.slice(7),newPassword:form.get('password')}),
        signal:AbortSignal.timeout(12000)
      });
      if(!response.ok)throw Error();
      setDone(true);
      history.replaceState(null,'','/');
      setMessage('Password changed. Return to the map to sign in.');
    }catch{setMessage('Reset unavailable or link expired. Request another email.')}
    finally{setPending(false)}
  }
  return <main style={{background:'#071121',color:'white',display:'grid',placeItems:'center',height:'100dvh',fontFamily:'system-ui'}}>
    <form onSubmit={submit} style={{display:'grid',gap:14,width:'min(350px,90vw)'}}>
      <h2>Reset password</h2>
      {!done && <><label>New password <input required name="password" type="password" minLength={8} autoComplete="new-password"/></label>
      <label>Repeat password <input required name="confirm" type="password" autoComplete="new-password"/></label>
      <button disabled={pending}>Change password</button></>}
      <p role="status">{message}</p><a style={{color:'#64e3ed'}} href="/">Return to map</a>
    </form>
  </main>;
}
