import {html,brand,nothing,button} from '../../ui/view.js'
import {usePasskey} from '../access/passkeys.js'
import {go} from '../../router.js'
const examplePhone='712 555 480'
export function signIn(ctx){
  const sent=ctx.route.key.endsWith('code')
  const mode=ctx.demo?'':ctx.route.query.get('method')
  const resubmit=()=>go('/sign-in')
  const error=(label)=>{document.querySelector('.auth [role=alert]').textContent=label}
  async function submit(e){
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    if(!ctx.demo){
      const result=await ctx.authenticate(data)
      if(!result.ok)error(result.say)
      return
    }
    if(!sent){
      if(data.get('phone').replace(/\D/g,'')!==examplePhone.replaceAll(' ',''))return error('Use the made-up number '+examplePhone+'.')
      go('/sign-in/code')
    }else{
      if(data.get('code')!=='418026')return error('Enter the six numbers shown for this demo.')
      ctx.switchTool('parcels')
    }
  }
  return html`<main class="auth" data-tool="shared"><div class="login">
    <a href=${ctx.demo?'../':'./'} class="login-brand">${brand(16)}${ctx.words.brand}</a>
    <form @submit=${submit} class=${sent?'code-entry':'phone-entry'}>
      <h1>${sent?'Type the code':ctx.firm.name}</h1>
      ${sent?html`<p>${ctx.demo?'Use the made-up code 418026. No message was sent.':'Enter the six numbers sent to your phone.'}</p>
        <label class="field"><span>Code</span><input class="digits" type="text" name="code" autocomplete="one-time-code" required maxlength="6" pattern="[0-9]{6}" inputmode="numeric" autofocus></label>
        <p>It works for 5 minutes</p>
        <button class="bt p ct" type="submit">Sign in</button>
        <label class="shared-computer"><input type="checkbox" name="shared">Other people use this computer</label>
        <small>You’re signed out after 20 minutes without a touch</small>
        ${button('Change the number',resubmit,'n','left')}`:html`
        <p>${ctx.demo?'Try signing in with the made-up phone number.':'Sign in with the phone number you work with.'}</p>
        <label class="field"><span>Phone number</span><span class="phone-input"><select name="prefix" aria-label="Country code"><option>+254</option>${ctx.demo?nothing:html`<option>+63</option><option>+92</option>`}</select>
        <input type="tel" required name="phone" aria-label="Phone number" .value=${ctx.demo?examplePhone:''} autocomplete=${ctx.demo?'off':'tel-national'}></span></label>
        ${mode?html`<label class="field">${mode==='starter'?'Starter password':'Owner password'}<input type="password" name="password" required autocomplete="current-password"></label>
        ${mode==='starter'?html`<label class="field">Choose a new password<input type="password" name="replacement" minlength="14" maxlength="72" required autocomplete="new-password"></label>`:nothing}
        <button class="bt p ct" type="submit">Sign in</button><a href="#/sign-in">Use a phone code</a>`:html`<button class="bt p ct" type="submit">Send me a code</button>
        ${ctx.demo?nothing:html`<p><a href="#/sign-in?method=starter">Use a starter password</a> · <a href="#/sign-in?method=owner">Owner sign-in</a></p>`}`}
        ${ctx.config.passkeys?html`<label class="shared-computer"><input type="checkbox" name="shared">Other people use this computer</label>${button('Use your passkey',()=>usePasskey(ctx),'ct')}`:nothing}
        <p class="new-here">New here? Ask the person who runs your hub to send you a link. You can’t make an account by yourself.</p>`}
      ${sent?html`<p class="code-note">Never share this code. Nobody from ${ctx.firm.name} will ask for it.</p>`:nothing}
      <p role="alert" class="bad"></p>
    </form><div class="login-foot"><span>English</span>${ctx.demo?'Made-up data':ctx.firm.name}</div>
    </div><div class="login-art"><img src="ui/sign-in.svg" alt=""></div></main>`
}
