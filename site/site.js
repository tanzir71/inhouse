// Keep the large demo captures out of the initial transfer, including hidden tabs.
const showPicture=frame=>{
  const template=frame.querySelector('template')
  if(template)template.replaceWith(template.content)
}
const pictures='IntersectionObserver' in window?new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries)if(isIntersecting){
    showPicture(target)
    pictures.unobserve(target)
  }
},{rootMargin:'320px 0px'}):null
for(const frame of document.querySelectorAll('.shot')){
  if(!frame.querySelector('template'))continue
  if(pictures)pictures.observe(frame)
  else showPicture(frame)
}
const tabs = [...document.querySelectorAll('[data-tab]')]
function choose(tab,focus) {
  for (const item of tabs) {
    const selected = item===tab
    item.tabIndex = selected ? 0 : -1
    item.setAttribute('aria-selected', selected)
    const panel = document.getElementById(item.getAttribute('aria-controls'))
    panel.hidden = !selected
  }
  if (focus) tab.focus()
}
tabs.forEach((tab,i)=>{
  tab.parentElement.setAttribute('role','tablist')
  tab.removeAttribute('aria-current')
  tab.setAttribute('role','tab')
  const panel = document.getElementById('choice-'+tab.dataset.tab)
  tab.setAttribute('aria-controls',panel.id)
  panel.setAttribute('role','tabpanel')
  panel.setAttribute('aria-labelledby',tab.id)
  tab.addEventListener('click',e=>{
    if (e.ctrlKey||e.metaKey||e.shiftKey) return
    e.preventDefault()
    choose(tab,true)
  })
  tab.addEventListener('keydown',e=>{
    const target = {ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:tabs.length-1,' ':i}[e.key]
    if (target===undefined) return
    e.preventDefault()
    choose(tabs[(target+tabs.length)%tabs.length],true)
  })
})
if (tabs.length) choose(tabs[0],false)

for (const menu of document.querySelectorAll('header details')) {
  document.addEventListener('click',e=>{
    if (!menu.contains(e.target)||e.target.closest('a')) menu.open=false
  })
  menu.addEventListener('keydown',e=>{
    if (e.key==='Escape'){menu.open=false; menu.querySelector('summary').focus()}
  })
  menu.addEventListener('focusout',e=>{if (!menu.contains(e.relatedTarget)) menu.open=false})
}
for (const button of document.querySelectorAll('[data-copy]')){
  const initial = button.textContent
  button.addEventListener('click',async()=>{
    try {
      await navigator.clipboard.writeText(button.dataset.copy)
      button.textContent='Copied'
      const status = document.querySelector('.notice')
      status.textContent='Copied'
      setTimeout(()=>{button.textContent=initial;status.textContent=''},1800)
    } catch {
      const dialog = document.querySelector('dialog')
      const text = dialog.querySelector('textarea')
      text.value = button.dataset.copy
      dialog.showModal()
      text.select()
    }
  })
}
const search = document.getElementById('filter-actions')
if (search){
  const actions = [...document.querySelectorAll('[data-action]')]
  function filter(){
    const term = search.value.trim().toLowerCase()
    let count=0
    for (const row of actions) {
      row.hidden = !row.textContent.toLowerCase().includes(term)
      if (!row.hidden) count++
    }
    for(const group of document.querySelectorAll('.action-group')) group.hidden=!group.querySelector('[data-action]:not([hidden])')
    document.getElementById('matches').textContent=count+' '+(count===1?'action':'actions')
  }
  search.addEventListener('input',filter)
  window.addEventListener('hashchange',()=>{search.value='';filter()})
}
