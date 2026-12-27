// Navegadores reais, base descartável e nenhum serviço externo.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium,webkit,expect}=require('@playwright/test');
const previous=process.cwd(),temp=fs.mkdtempSync(path.join(os.tmpdir(),'sp-departments-ui-'));process.chdir(temp);
Object.assign(process.env,{DB_PATH:':memory:',NODE_ENV:'test',EMAIL_ENABLED:'false',PLATFORM_ADMIN_EMAILS:'ui@example.invalid',FRONTEND_PATH:path.resolve(__dirname,'../../../frontend')});
const app=require('../app'),{db}=require('../config/database'),auth=require('../services/authService'),orgs=require('../services/orgService'),ws=require('../services/platformWorkspace');
const PASSWORD='SyntheticPlatform123!',user=auth.createUser({name:'Teste Áreas',email:'ui@example.invalid',password:PASSWORD});db.prepare('UPDATE users SET platform_admin=1 WHERE id=?').run(user.id);
const org=orgs.createOrganization('Cliente de teste');const session=auth.createPlatformSession(user.id).sessionId;
let server,browser;
async function main(){
 server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.on('listening',resolve));const base=`http://127.0.0.1:${server.address().port}`;
 await require('../services/platformAccess').unlock(session,user.id,PASSWORD);
 browser=await(process.env.BROWSER_ENGINE==='webkit'?webkit:chromium).launch({headless:true});const ctx=await browser.newContext();await ctx.addCookies([{name:auth.SESSION_COOKIE,value:session,url:base}]);const page=await ctx.newPage();
 await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 async function visit(route){await page.goto(base+route);await expect(page.locator('#pl-content')).not.toContainText('A carregar…');await expect(page.getByRole('heading',{name:'Não foi possível carregar',exact:true})).toHaveCount(0);}
 // Abre uma área pela barra lateral e confirma que uma página não aparece nas ligações dela.
 async function openArea(area){await page.evaluate(a=>document.querySelector(`#pl-nav [data-area=${a}]`).click(),area);await expect(page.locator(`#pl-nav [data-area=${area}][aria-current]`)).toHaveCount(1);await expect(page.locator('#pl-content')).not.toContainText('A carregar…');}
 async function noLink(area,url){await openArea(area);await expect(page.locator('#pl-content')).not.toContainText('não faz parte dos seus cargos');assert.notEqual(new URL(page.url()).pathname,url);await expect(page.locator(`#pl-subnav a[href="${url}"]`)).toHaveCount(0);}
 await visit('/plataforma/comercial/contactos');await page.getByRole('button',{name:'Novo registo',exact:true}).click();await page.locator('#ws-title').fill('Alojamento interessado');await page.locator('#ws-data_email').fill('interessado@example.invalid');await page.getByRole('button',{name:'Guardar',exact:true}).click();await expect(page.locator('#pl-content h2')).toHaveText('Alojamento interessado');
 const lead=db.prepare("SELECT id FROM platform_records WHERE kind='lead'").get();
 await page.getByRole('link',{name:'Ver propostas',exact:true}).click();await page.getByRole('button',{name:'Novo registo',exact:true}).click();await expect(page.locator('#ws-related_id')).toHaveValue(lead.id);await page.locator('#ws-title').fill('Proposta de adesão');await page.locator('#ws-data_amount_cents').fill('29,90');await page.getByRole('button',{name:'Guardar',exact:true}).click();await expect(page.locator('#pl-content h2')).toHaveText('Proposta de adesão');assert.equal(JSON.parse(db.prepare("SELECT data_json FROM platform_records WHERE kind='proposal'").get().data_json).amount_cents,2990);
 await visit('/plataforma/marketing/campanhas');await page.getByRole('button',{name:'Novo registo',exact:true}).click();await page.locator('#ws-title').fill('Campanha de lançamento');await page.locator('#ws-data_goal').fill('Apresentar a plataforma');await page.getByRole('button',{name:'Guardar',exact:true}).click();await expect(page.locator('#pl-content h2')).toHaveText('Campanha de lançamento');
 await page.getByRole('button',{name:'Criar tarefa ligada'}).click();await expect(page.locator('#tk-f-title')).toHaveValue('Campanha de lançamento');await expect(page.locator('#tk-f-department')).toHaveValue('marketing');await page.getByRole('button',{name:'Criar tarefa',exact:true}).click();await expect(page.locator('#tk-panel')).toContainText('Campanha de lançamento');assert.ok(db.prepare('SELECT record_id FROM platform_tasks').get().record_id);
 const subscription=ws.save(user,'subscription',null,{title:'Plano mensal',status:'active',organization_id:org.id,data:{amount_cents:2990}});
 await visit('/plataforma/financas/pagamentos?organization_id='+org.id+'&related_id='+subscription.id);await page.getByRole('button',{name:'Novo registo',exact:true}).click();await page.locator('#ws-title').fill('Mensalidade de teste');await page.locator('#ws-data_amount_cents').fill('29,90');await page.locator('#ws-data_date').fill('2026-11-11');await page.locator('#ws-status').selectOption('paid');await page.locator('#ws-data_paid_date').fill('2026-11-11');await page.getByRole('button',{name:'Guardar',exact:true}).click();await expect(page.locator('#pl-content h2')).toHaveText('Mensalidade de teste');
 await visit('/plataforma/clientes/'+org.id+'?area=finance');await expect(page.locator('#pl-content')).toContainText('Mensalidade de teste');
 await visit('/plataforma/comercial/acessos?lead_id='+lead.id);await expect(page.locator('#tr-name')).toHaveValue('Alojamento interessado');await page.locator('#tr-days').fill('14');await page.getByRole('button',{name:'Criar acesso e convite'}).click();await expect(page.locator('#tr-invite')).toBeVisible();assert.match(await page.locator('#tr-invite').inputValue(),/invite=/);
 const demo=db.prepare("SELECT organization_id FROM platform_trial_access WHERE mode='demo'").get();assert.equal(db.prepare('SELECT COUNT(*) n FROM reservations WHERE organization_id=?').get(demo.organization_id).n,3);
 const demoContext=await browser.newContext();await demoContext.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());const accepted=await demoContext.request.post(base+'/auth/invitations/accept',{data:{token:new URL(await page.locator('#tr-invite').inputValue()).searchParams.get('invite'),name:'Interessado UI',password:PASSWORD,confirm_password:PASSWORD}});assert.equal(accepted.status(),201);const demoPage=await demoContext.newPage();await demoPage.goto(base+'/dashboard');await expect(demoPage.locator('body')).toHaveClass(/auth-ready/);await expect(demoPage.locator('#trial-access-banner')).toContainText('Demonstração');await demoContext.close();
 const issue=ws.save(user,'issue',null,{title:'Problema de calendário',organization_id:org.id,data:{type:'bug'}});
 await visit('/plataforma/produto/pedidos/'+issue.id);await page.locator('#ws-comment').fill('Verificado no telemóvel');await page.getByRole('button',{name:'Adicionar comentário'}).click();await expect(page.locator('#pl-content')).toContainText('Verificado no telemóvel');
 // A01: navegação A→B com a resposta de A a chegar por último; as ações têm de visar B.
 const leadA=ws.save(user,'lead',null,{title:'Contacto A lento',status:'new',data:{email:'a@example.invalid'}});
 const leadB=ws.save(user,'lead',null,{title:'Contacto B rápido',status:'new',data:{email:'b@example.invalid'}});
 await visit('/plataforma/comercial/contactos');
 let releaseA;const holdA=new Promise(resolve=>{releaseA=resolve;});let aRequested;const aSeen=new Promise(resolve=>{aRequested=resolve;});
 await page.route('**/api/platform/workspace/records/lead/'+leadA.id,async route=>{aRequested();await holdA;await route.continue();});
 const deletes=[];
 await page.route('**/api/platform/workspace/records/lead/*',route=>{if(route.request().method()==='DELETE'){deletes.push(route.request().url());return route.abort();}return route.fallback();});
 const go=p=>page.evaluate(x=>{history.pushState({},'',x);window.dispatchEvent(new PopStateEvent('popstate'));},p);
 await go('/plataforma/comercial/contactos/'+leadA.id);await aSeen;
 await go('/plataforma/comercial/contactos/'+leadB.id);await expect(page.locator('#pl-content h2')).toHaveText('Contacto B rápido');
 releaseA();await page.waitForTimeout(500);
 await expect(page.locator('#pl-content h2')).toHaveText('Contacto B rápido');
 await page.getByRole('button',{name:'Apagar',exact:true}).click();await page.getByRole('button',{name:'Confirmar: apagar definitivamente'}).click();
 await expect.poll(()=>deletes.length).toBe(1);
 assert.ok(deletes[0].endsWith('/records/lead/'+leadB.id),'o apagar visa o registo apresentado: '+deletes[0]);
 await page.unroute('**/api/platform/workspace/records/lead/'+leadA.id);await page.unroute('**/api/platform/workspace/records/lead/*');
 // A11: dois acessos seguidos sem recarregar; o botão do segundo formulário fica ativo.
 await visit('/plataforma/comercial/acessos');
 for(const n of ['Primeiro','Segundo']){
  await page.locator('#pl-content details').first().evaluate(d=>{d.open=true;});await page.locator('#tr-name').fill('Estabelecimento '+n);await page.locator('#tr-email').fill(n.toLowerCase()+'@example.invalid');
  await page.getByRole('button',{name:'Criar acesso e convite'}).click();await expect(page.getByRole('article').filter({hasText:'Estabelecimento '+n})).toHaveCount(1);
  await page.locator('#pl-content details').first().evaluate(d=>{d.open=true;});await expect(page.getByRole('button',{name:'Criar acesso e convite'})).toBeEnabled();
 }
 const routes=['/plataforma','/plataforma/comercial/contactos','/plataforma/comercial/propostas','/plataforma/comercial/acessos','/plataforma/clientes/acompanhamento','/plataforma/marketing','/plataforma/marketing/campanhas','/plataforma/marketing/conteudos','/plataforma/marketing/materiais','/plataforma/financas','/plataforma/financas/subscricoes','/plataforma/financas/pagamentos','/plataforma/financas/despesas','/plataforma/produto/pedidos','/plataforma/produto/versoes','/plataforma/operacoes','/plataforma/operacoes/manutencoes','/plataforma/operacoes/exportacoes','/plataforma/administracao/equipa','/plataforma/administracao/configuracoes','/plataforma/suporte/respostas','/plataforma/tarefas','/plataforma/evolucao'];
 for(const width of [1280,360]) for(const look of [{look:'classico',mode:'auto'},{look:'vidro',mode:'claro'},{look:'vidro',mode:'escuro'}]){
  await page.setViewportSize({width,height:900});for(const route of routes){await visit(route);await page.evaluate(p=>AppAppearance.apply(p),look);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`overflow ${route} ${width} ${look.mode}`);if(process.env.DEPARTMENT_ARTIFACTS_DIR&&look.look==='classico'&&['/plataforma/marketing','/plataforma/comercial/acessos','/plataforma/financas'].includes(route)){fs.mkdirSync(process.env.DEPARTMENT_ARTIFACTS_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.DEPARTMENT_ARTIFACTS_DIR,`${width}-${route.replaceAll('/','-')}.png`)});}}
 }
 await page.setViewportSize({width:360,height:900});await visit('/plataforma/financas');await page.locator('#pl-menu').click();await expect(page.locator('#pl-side')).toBeVisible();await page.locator('#pl-nav [data-area=clientes]').click();await expect(page.locator('#pl-title')).toHaveText('Estabelecimentos');await expect(page.locator('#pl-menu')).toHaveAttribute('aria-expanded','false');await page.locator('.pl-sub-toggle').click();await page.locator('#pl-subnav').getByRole('link',{name:'Pagamentos',exact:true}).click();await expect(page.locator('#pl-title')).toHaveText('Pagamentos');await expect(page.locator('#pl-menu')).toHaveAttribute('aria-expanded','false');
 await visit('/plataforma/comercial/contactos/inexistente');await expect(page.getByRole('heading',{name:'Página não encontrada',exact:true})).toBeVisible();await visit('/plataforma/marketing');
 db.prepare("UPDATE users SET platform_role='marketing' WHERE id=?").run(user.id);await visit('/plataforma/marketing');await expect(page.locator('#pl-nav [data-area]')).toHaveCount(5);await noLink('clientes','/plataforma/financas');await noLink('clientes','/plataforma/financas/subscricoes');await noLink('suporte','/plataforma/suporte');await noLink('suporte','/plataforma/suporte/respostas');for(const url of ['/plataforma/financas/despesas','/plataforma/administracao/equipa','/plataforma/administracao/configuracoes','/plataforma/registo','/plataforma/pacotes'])await noLink('sistema',url);await visit('/plataforma/financas');await expect(page.locator('#pl-content')).toContainText('não faz parte dos seus cargos');
 // Vários cargos: Marketing + Suporte vê as duas áreas, continua sem Finanças.
 require('../services/platformAccess').setPlatformRoles(user.id,['marketing','support']);await require('../services/platformAccess').unlock(session,user.id,PASSWORD);await visit('/plataforma/marketing');await openArea('suporte');await expect(page.locator('#pl-subnav a[href="/plataforma/suporte"]')).toHaveCount(1);await noLink('clientes','/plataforma/financas');
 assert.deepEqual(errors,[]);console.log('OK: áreas e subpáginas, CRM/propostas, marketing/tarefas, movimentos/clientes, demonstrações, comentários, permissões e 138 combinações de página/largura/aspeto.');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}db.close();process.chdir(previous);fs.rmSync(temp,{recursive:true,force:true});});
