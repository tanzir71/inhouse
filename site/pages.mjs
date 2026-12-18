import {page} from './layout.mjs'
import {home} from './home.mjs'
import {tool,uses} from './tools.mjs'
import {guides} from './guides.mjs'
import {read,words,cap,tools,writeScreens} from './common.mjs'

export function pages({write,copy}){
  const publish = (...args) => page(write,...args)
  write('site.css',['tokens','site','responsive'].map(name=>read('site/'+name+'.css')).join('\n'))
  write('site.js',read('site/site.js'))
  write('mark.svg',read('site/mark.svg'))
  copy('site/share','share')
  publish('','Open source operations tools','Six open source tools for firms that move goods, send people out and settle money.',home())
  for (const id of tools) publish(id+'/',cap(id),words.tools[id].intro,tool(id),id)
  publish('use-cases/','Use cases','Explore eight kinds of work and the tools to start with.',uses(),'use-cases')
  guides(publish)
  writeScreens(write)
}
