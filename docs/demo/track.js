;(()=>{
  const script=document.currentScript
  if(!script)return
  const url=new URL('./',script.src)
  const shop=script.getAttribute('data-shop')||''
  const form=document.createElement('form')
  const input=document.createElement('input')
  input.type='text'
  input.required=true
  input.autocomplete='off'
  input.maxLength=21
  input.placeholder='Parcel number'
  input.setAttribute('aria-label','Parcel number')
  const button=document.createElement('button')
  button.type='submit'
  button.textContent='Track'
  form.append(input,button)
  form.addEventListener('submit',event=>{
    event.preventDefault()
    const number=input.value.trim()
    if(!number)return
    url.hash='/t/'+encodeURIComponent(number)+(shop?'?shop='+encodeURIComponent(shop):'')
    window.open(url.href,'_blank','noopener,noreferrer')
  })
  script.insertAdjacentElement('afterend',form)
})()
