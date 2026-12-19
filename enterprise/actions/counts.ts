import { can, personnel } from '../access.js'
import { Context } from '../actions.js'
import { type Row, bad, catalog, decode, denied, encode, fail, fields, missing, now } from '../core.js'
import { privateFile } from '../files.js'
import { count, defaults, nonempty, roundMoney, sequence, sequential, unique, values } from '../records.js'
import { makeLink, queueNotice } from '../sessions.js'
import { postMoney } from './accounts.js'
import { hub, many } from './parcels.js'
import { inventoryChange, product } from './plan.js'

export async function stockPeople(c: Context): Promise<any> {
  let where
  let args
  ;[where, args] = c.scope('g.place_id', null, null, 'p.id')
  return await c.db.all(
    `SELECT DISTINCT p.id,p.name FROM person p JOIN grant_ g ON g.person_id=p.id JOIN role r ON g.role_id=r.id
        WHERE (${where}) AND p.state='active' AND r.off_at IS NULL AND g.ended_at IS NULL AND (g.until_at IS NULL OR g.until_at>?) AND r.can ILIKE '%plan.counts.add%' ORDER BY p.name`,
    [...args, now()],
  )
}

export async function inventory(c: Context): Promise<any> {
  let from
  let to
  let item
  let where
  let args
  let amountsValue
  let coming
  const db = c.db
  const i = c.input
  if (c.name === 'plan.move_stock') {
    from = await hub(c, i.from_place)
    to = await hub(c, i.to_place)
    if (from.id === to.id) {
      bad('Choose a different destination.')
    }
    item = await product(db, i.item)
    await inventoryChange(c, from.id, item.id, -i.cases, 0, 'moved', to.id)
    return await inventoryChange(c, to.id, item.id, i.cases, 0, 'moved', from.id)
  }
  ;[where, args] = c.scope('id')
  const placesValue = await db.all(
    `SELECT id,name FROM place WHERE (${where}) AND closed_at IS NULL AND (?::text IS NULL OR id=?) ORDER BY rowid`,
    [...args, i?.place ?? null, i?.place ?? null],
  )
  const items = await db.all(
    'SELECT id,name,code,per_case FROM item WHERE off_at IS NULL AND (?::text IS NULL OR id=?) ORDER BY name LIMIT 100 OFFSET ?',
    [i?.item ?? null, i?.item ?? null, (i.page - 1) * 100],
  )
  const rows: any[] = []
  for (let r of values(items)) {
    amountsValue = Object.create(null)
    coming = 0
    for (let p of values(placesValue)) {
      amountsValue[p.id] = Math.trunc(
        Number(await db.value('SELECT cases FROM stock WHERE item_id=? AND place_id=?', [r.id, p.id])) || 0,
      )
      coming += Math.trunc(
        Number(
          await db.value(
            "SELECT sum(l.cases) FROM buy_line l JOIN buy_order b ON l.buy_order_id=b.id WHERE b.place_id=? AND l.item_id=? AND b.state IN ('sent','confirmed','part_received')",
            [p.id, r.id],
          ),
        ) || 0,
      )
    }
    rows.push(
      defaults(defaults(r, { amounts: amountsValue, coming }), {
        total: values(amountsValue).reduce((sum: number, item) => sum + Number(item), 0),
      }),
    )
  }
  return defaults({ places: placesValue, rows }, { people: await stockPeople(c) })
}

export async function counterLink(c: Context, id: string, person: string, place: string): Promise<Row> {
  let p
  let url
  const db = c.db
  p = await personnel(db, person)
  if (!can(p, catalog()['plan.save_count'], { place_id: place, person_id: person }).ok) {
    bad('Choose a counter who can work at this place.')
  }
  const link = await makeLink(db, 'count', id, person, 3 * 86400)
  if ((url = await db.setting('public_url')) && p.phone) {
    await queueNotice(
      db,
      p.phone,
      'Count the assigned shelves. ' + String(url).replace(/\/+$/, '') + '/#/c/' + link,
      'count',
    )
  }
  return { name: p.name, link }
}

export async function countView(c: Context, r: Row, blind: boolean = false): Promise<any> {
  let data
  const db = c.db
  const id = r.id
  const name = ((await db.row('place', r.place_id)) ?? missing()).name
  const lines: any[] = []
  for (let l of values(
    await db.all(
      'SELECT l.*,i.name,i.code,i.per_case FROM count_line l JOIN item i ON i.id=l.item_id WHERE count_id=? ORDER BY l.rowid',
      [id],
    ),
  )) {
    data = defaults(fields(l, ['id', 'shelf', 'name', 'per_case']), { item: l.code })
    if (blind) {
      if (l.first != null && (!l.gap_pieces || l.second != null || l.by === c.who.id || l.how)) {
        continue
      }
    } else {
      data = defaults(data, fields(l, ['how', 'note', 'first', 'second', 'books', 'damaged', 'best_before']))
      for (let n of ['first', 'second']) {
        if (data[n] != null) {
          data[n] += l[n + '_pieces'] / l.per_case
        }
      }
      data.books += l.loose / l.per_case
      data.gap = (l?.gap_pieces ?? 0) / l.per_case
    }
    lines.push(data)
  }
  const summary: Row = {
    id,
    name: 'Stock count ' + r.code,
    place: blind ? name : r.place_id,
    code: r.code,
    lines,
  }
  if (blind) {
    return summary
  }
  return defaults(summary, {
    shelves: decode(r.shelves),
    who: decode(r.who),
    location: name,
    state: r.state,
    at: r.started_at,
  })
}

export async function updateCount(c: Context, id: string): Promise<Row> {
  const db = c.db
  const open = await db.value('SELECT 1 FROM count_line WHERE count_id=? AND first IS NULL', [id])
  const gaps = await db.value('SELECT 1 FROM count_line WHERE count_id=? AND gap_pieces<>0 AND how IS NULL', [id])
  const state = open ? 'counting' : gaps ? 'gaps' : 'settled'
  await c.update('stock_count', id, { state })
  return { id, state }
}

export async function counts(c: Context): Promise<Row> {
  let place: string
  let peopleValue
  let items
  let shelves
  let r: Row
  let where
  let args
  let rows
  let link
  let id
  let a
  let unit
  let pieces
  let gap
  let which
  let line: Row
  let p
  let item
  const db = c.db
  const i = c.input
  const who = c.who.id
  if (c.name === 'plan.start_count') {
    place = (await hub(c, i.place)).id
    peopleValue = many(i.who, 50)
    items = await db.all('SELECT * FROM stock WHERE place_id=? ORDER BY item_id', [place])
    if (!nonempty(items)) {
      bad('Add opening stock for this place before counting.')
    }
    shelves = !!nonempty(i?.shelves) ? many(i.shelves) : values(sequence(1, count(items))).map((n: any) => 'A' + n)
    r = await c.add('stock_count', {
      code: 'C-' + (await db.serial('count', 100)),
      place_id: place,
      shelves: encode(shelves),
      who: encode(peopleValue),
      started_at: now(),
      state: 'counting',
    })
    for (let [n, item] of values(items).entries()) {
      await c.add('count_line', {
        count_id: r.id,
        item_id: item.item_id,
        books: item.cases,
        loose: item.loose,
        shelf: shelves[n % count(shelves)],
      })
    }
    return {
      id: r.id,
      links: await sequential(values(peopleValue), async (p: any) => await counterLink(c, r.id, p, place)),
    }
  }
  if (c.name === 'plan.list_counts') {
    ;[where, args] = c.scope('place_id')
    rows = await db.all(
      `SELECT * FROM stock_count WHERE (${where}) AND (?::text IS NULL OR state=?) AND (?::text IS NULL OR place_id=?) ORDER BY rowid DESC`,
      [...args, i?.state ?? null, i?.state ?? null, i?.place ?? null, i?.place ?? null],
    )
    return await sequential(values(rows), async (r: any) => await countView(c, r))
  }
  if (values(['plan.open_count', 'plan.save_count']).includes(c.name)) {
    link = c.who.link ?? null
    id = i?.count ?? link?.about_id ?? missing()
    r = (await db.row('stock_count', id)) ?? missing()
    c.guard(r)
    if (!values(decode(r.who)).includes(who)) {
      missing()
    }
    if (c.name === 'plan.open_count') {
      if (!link || link.kind !== 'count') {
        missing()
      }
      return await countView(c, r, true)
    }
    if (!!nonempty(i?.photo)) {
      await privateFile(db, c.who, i.photo, 'count')
    }
    if (r.state === 'settled') fail('conflict','This count has closed.',{theirs:{state:r.state}})
    if (!i.lines || count(i.lines) > 500) {
      bad('Choose an open shelf.')
    }
    for (let l of values(i.lines)) {
      a = (await db.row('count_line', l?.id ?? '')) ?? missing()
      if (a.count_id !== id || a.shelf !== i.shelf) missing()
      if (a.how || a.second != null || a.by === who)
        fail('conflict','A count for this shelf was already saved.',{theirs:{state:r.state,shelf:i.shelf,line:a.id}})
      unit = (await product(db, a.item_id)).per_case
      pieces = l?.loose ?? 0
      if (
        !Number.isSafeInteger(l?.cases ?? null) ||
        l.cases < 0 ||
        !Number.isSafeInteger(pieces) ||
        pieces < 0 ||
        pieces >= unit
      ) {
        bad('Enter whole cases and loose pieces.')
      }
      gap = (l.cases - a.books) * unit + pieces - a.loose
      which = a.first == null ? 'first' : 'second'
      await c.update('count_line', a.id, {
        [which]: l.cases,
        [which + '_pieces']: pieces,
        [which === 'first' ? 'by' : 'second_by']: who,
        at: now(),
        gap: Math.trunc(gap / unit),
        gap_pieces: gap,
        how: gap ? null : 'agrees',
        damaged: Math.trunc(Number(!!nonempty(l?.damaged)) || 0),
        best_before: l?.best_before ?? null,
        photo_id: i?.photo ?? null,
      })
    }
    await updateCount(c, id)
    return { saved: i.shelf }
  }
  const write = c.name === 'plan.write_off'
  const lines = write ? many(i.lines) : [i.line]
  let amount = 0
  for (let id of values(lines)) {
    line = (await db.row('count_line', id)) ?? missing()
    r = (await db.row('stock_count', line.count_id)) ?? missing()
    c.guard(r)
    if (line.how || !line.gap_pieces) {
      bad('Choose an unsettled difference.')
    }
    if (!write && i.how === 'count_again') {
      peopleValue = values(values(await stockPeople(c)).filter((p: any) => p.id !== line.by))
      if (!nonempty(peopleValue)) {
        bad('Invite another counter first.')
      }
      p = peopleValue[0].id
      await c.update('count_line', id, {
        second: null,
        second_pieces: null,
        second_by: null,
        note: i?.note ?? null,
      })
      await c.update('stock_count', r.id, { who: encode(values(unique([...decode(r.who), p]))) })
      return await counterLink(c, r.id, p, r.place_id)
    }
    if (line.second == null || line.second_by === line.by) {
      bad('Have a second person count the shelf.')
    }
    gap = line.gap_pieces
    item = await product(db, line.item_id)
    if (write) {
      if (gap >= 0) {
        bad('Write off shortages only.')
      }
      if (values([line.by, line.second_by]).includes(c.who.id) && !c.approver) {
        c.waiting = 'Another person must approve this write-off.'
      }
      if (c.approver && values([line.by, line.second_by]).includes(c.approver.id)) {
        denied('An independent person must approve the write-off.')
      }
      amount += Math.trunc(Number(roundMoney((-gap * item.cost) / item.per_case)) || 0)
      await inventoryChange(c, r.place_id, item.id, 0, gap, 'written_off', id)
    } else if (gap > 0 && i.how === 'found') {
      await inventoryChange(c, r.place_id, item.id, 0, gap, 'counted', id)
    }
    await c.update('count_line', id, { how: i?.why ?? i.how, note: i?.note ?? '' })
    await updateCount(c, r.id)
  }
  if (write) {
    c.guard(null, amount)
    if (amount) {
      await postMoney(c, amount, 'Stock', 'Losses', 'Stock written off · ' + i.why)
    }
  }
  return { settled: count(lines) }
}
