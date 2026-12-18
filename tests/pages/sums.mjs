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
