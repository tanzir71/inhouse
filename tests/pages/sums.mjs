import assert from 'node:assert/strict'

const value=text=>Number(text.replace(/[^\d.-]/g,''))
export async function orderSums(page){
  const table=page.getByRole('table',{name:'Orders',exact:true})
  await table.waitFor()
  const totals=await table.locator('tbody tr.sel td:nth-child(8)').evaluateAll(cells=>cells.map(el=>el.innerText.split('\n')[0]))
  const summary=await page.locator('.sb').innerText()
  assert.equal(Number(summary.match(/(\d+) parcels/)[1]),totals.length)
  assert.equal(value(summary.match(/KES ([\d,]+)/)[1]),totals.map(value).reduce((n,v)=>n+v,0))
}
export async function coverageSums(page){
  const rows=await page.locator('table').first().locator('tbody tr').evaluateAll(nodes=>nodes.map(row=>[...row.cells].map(c=>c.innerText)))
  const list=rows.filter(r=>r.length>3&&!r[0].includes('Total'))
  assert.equal(list.length,7)
  const sums=list[0].map((_,i)=>list.reduce((sum,r)=>sum+value(r[i]),0))
  assert.deepEqual(sums.slice(1,4),[2386,1970,416])
  for(const row of list){
    assert.equal(value(row[1])-value(row[2]),value(row[3]))
    assert.equal(Math.round(value(row[2])*100/value(row[1])),value(row[4]))
  }
}
const sum=(rows,index)=>rows.reduce((n,row)=>n+value(row[index]),0)
const cells=locator=>locator.evaluateAll(rows=>rows.map(row=>Array.from(row.cells,c=>c.innerText.trim())))
const totals=page=>page.locator('.kp dd b').evaluateAll(nodes=>nodes.map(n=>n.innerText)).then(ns=>ns.map(value))
const cents=n=>Math.round(100*n)
async function pages(page){
  const all=[],next=page.getByRole('button',{name:'Next',exact:true})
  const lines=page.locator('table tbody tr[data-record]')
  for(;;){
    const first=await lines.first().getAttribute('data-record')
    all.push(...await cells(lines))
    if(!await next.count()||await next.isDisabled())return all
    await next.click()
    await page.waitForFunction(prev=>document.querySelector('tbody tr[data-record]')?.dataset.record!==prev,first)
    await lines.first().waitFor()
    assert.ok(all.length<1000,'Page did not advance')
  }
}
export async function dispatchSums(page){
  const records=page.locator('.run-list tr[data-record]')
  await records.first().waitFor()
  const runs=await cells(records)
  assert.equal(runs.length,9)
  for(const [id,,stops,cash] of runs){
    await page.getByRole('button',{name:id,exact:true}).click()
    await page.locator('.run-list tr.sel[data-record="'+id+'"]').waitFor()
    const rows=await cells(page.locator('.dispatch table').last().locator('tbody tr'))
    assert.equal(rows.length,value(stops),id)
    assert.equal(sum(rows,2),value(cash),id)
  }
}
export async function purchaseSums(page){
  const make=page.getByRole('button',{name:/^Make \d+ orders?, PHP/})
  await make.waitFor()
  for(let i=0;i<2;i++){
    const picked=await cells(page.locator('tbody tr:has(input:checked)'))
    assert.equal(picked.length,4-i)
    const [,count,cost]=(await make.innerText()).match(/Make (\d+) orders?, PHP ([\d,]+)/)
    assert.equal(new Set(picked.map(row=>row[2])).size,Number(count))
    assert.equal(sum(picked,10),value(cost))
    if(!i){
      await page.locator('tbody tr input:checked').first().uncheck()
      await page.waitForFunction(()=>document.body.innerText.includes('3 items'))
    }
  }
}
export async function paySums(page){
  await page.getByText('To pay now',{exact:true}).first().waitFor()
  const rows=await pages(page)
  assert.equal(rows.length,31)
  assert.deepEqual(await totals(page),[9,8,2,5,6,7].map(i=>sum(rows,i)))
  for(const row of rows){
    await page.getByRole('cell',{name:row[0],exact:true}).click()
    const details=page.locator('aside.detail').filter({has:page.getByRole('heading',{name:row[0],exact:true})})
    const text=await details.innerText()
    const rate=value(text.match(/parcels × ([\d,.]+)/)[1])
    const fuelRate=value(text.match(/km × ([\d,.]+)/)[1])
    assert.equal(value(row[5]),value(row[4])*fuelRate,row[0])
    assert.equal(value(row[9]),value(row[2])*rate+value(row[5])+value(row[6])-value(row[7])-value(row[8]),row[0])
  }
}
export async function payableSums(page){
  await page.getByText('Due now',{exact:true}).waitFor()
  const rows=await pages(page)
  assert.equal(rows.length,28)
  for(const row of rows)assert.equal(cents(value(row[8])),cents(value(row[5])-value(row[6])-value(row[7])),row[0])
  const due=date=>sum(rows.filter(r=>r[3]<=date&&value(r[8])>0),8)
  const debt=-sum(rows.filter(r=>value(r[8])<0),8)
  assert.deepEqual((await totals(page)).map(cents),[due('2026-12-18'),due('2026-12-25'),due('2027-01-01'),debt].map(cents))
}
export async function reviewSums(page){
  await page.getByText('Still to review',{exact:true}).waitFor()
  const rows=await pages(page)
  const waiting=rows.filter(r=>r[5]==='Waiting')
  assert.equal(rows.length,64)
  assert.deepEqual(await totals(page),[rows.length-waiting.length,waiting.length,waiting.filter(r=>r[4]==='Take away').length,rows.filter(r=>r[5]==='Removed').length])
}
export async function evidenceSums(page){
  await page.getByText('In question',{exact:true}).first().waitFor()
  const rows=await cells(page.locator('table tbody tr'))
  assert.equal(rows.length,8)
  const amount=(await page.locator('body').innerText()).match(/In question\s+([\d,]+)/)
  assert.equal(sum(rows,3),value(amount[1]))
}

export async function pickupSums(page){
  const rows=await pages(page)
  const missing=rows.filter(row=>row[4]==='Nobody yet').length
  assert.deepEqual(await totals(page),[rows.length,sum(rows,1),rows.length-missing,missing])
}
export async function riderSums(page){
  const rows=await pages(page)
  assert.deepEqual((await totals(page)).slice(0,3),[new Set(rows.map(r=>r[1])).size,rows.length,sum(rows,4)])
}
export async function merchantSums(page){
  const rows=await pages(page)
  const caption=await page.locator('.directory-summary figcaption').innerText()
  const summary=caption.match(/[\d,]+/g).map(value)
  assert.deepEqual(summary,[sum(rows,2),rows.filter(r=>value(r[2])>0).length])
}
export async function decisionSums(page){
  const rows=await pages(page)
  const [confirmed,cleared,partly]=['confirmed','cleared','partly'].map(state=>rows.filter(r=>r[7]===state).length)
  assert.equal(confirmed+cleared+partly,rows.length)
  assert.deepEqual(await totals(page),[confirmed,cleared,partly,Math.round(100*confirmed/(confirmed+cleared))])
}
export async function accuracySums(page){
  const rows=await pages(page)
  const ratios=await page.locator('table .ratio-bar').evaluateAll(bars=>bars.map(bar=>bar.title.match(/\d+/g).map(Number)))
  assert.equal(ratios.length,rows.length)
  for(const [i,[confirmed,cleared]] of ratios.entries()){
    const row=rows[i],total=confirmed+cleared
    assert.equal(value(row[1]),total,row[0])
    if(total)assert.equal(value(row[2]),Math.round(100*confirmed/total),row[0])
  }
  assert.deepEqual((await totals(page)).slice(0,3),[0,1].map(i=>ratios.reduce((n,pair)=>n+pair[i],0)).concat(sum(rows,4)))
}
