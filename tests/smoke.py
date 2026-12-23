from playwright.sync_api import sync_playwright
import os

# Start npm run preview before running this test. Use an unconfigured demo build.
url=os.environ.get("CINESTATS_URL","http://localhost:4173/")
with sync_playwright() as p:
  browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE') or None,headless=True)
  page=browser.new_page(viewport={'width':1440,'height':1000})
  failures=[]
  page.on('pageerror',lambda err: failures.append(str(err)))
  page.goto(url,wait_until='networkidle')
  print('heading:',page.locator('h1').inner_text())
  print('poster images loaded',page.locator('.poster img').count(),'fallback',page.locator('.poster-fallback').count())
  page.get_by_role('button',name='Добавить фильм',exact=True).click()
  page.get_by_role('button',name='Добавить вручную').click()
  page.get_by_label('Название',exact=True).fill('Тестовый фильм')
  page.get_by_label('Год',exact=True).fill('2020')
  page.get_by_label('Жанры через запятую').fill('Драма, Комедия')
  page.get_by_label('Длительность (мин)').fill('120')
  page.get_by_role('button',name='Продолжить').click()
  page.get_by_role('button',name='8',exact=True).click()
  page.get_by_label('Мнение').fill('Проверка сохранения.')
  page.get_by_role('checkbox',name='В избранное').check()
  page.get_by_role('button',name='Сохранить',exact=True).click()
  page.get_by_role('button',name='Медиатека',exact=True).click()
  assert page.get_by_role('button',name='Изменить Тестовый фильм').count()==1
  page.reload(wait_until='networkidle')
  page.get_by_role('button',name='Избранное',exact=True).click()
  page.get_by_role('button',name='Изменить Тестовый фильм').click()
  assert page.get_by_label('Мнение').input_value()=='Проверка сохранения.'
  page.get_by_role('button',name='Удалить',exact=True).click()
  page.get_by_role('button',name='Подтвердить удаление').click()
  assert page.get_by_role('button',name='Изменить Тестовый фильм').count()==0
  page.get_by_role('button',name='Пользователи',exact=True).click()
  page.get_by_role('button',name='Открыть медиатеку').first.click()
  assert page.get_by_role('button',name='Открыть Интерстеллар').count()==1
  page.get_by_role('button',name='Сравнить оценки').click()
  assert page.get_by_text('Общие оценки').count()==1
  page.get_by_role('button',name='Настройки',exact=True).click()
  assert page.get_by_text('Supabase',exact=True).count()==1
  page.get_by_role('button',name='Войти / зарегистрироваться').click()
  assert page.get_by_role('dialog').count()==1
  page.keyboard.press('Escape')
  page.get_by_role('button',name='Обзор',exact=True).click()
  page.set_viewport_size({'width':390,'height':844})
  page.wait_for_timeout(400)
  print('mobile overflow',page.evaluate('document.documentElement.scrollWidth - innerWidth'))
  assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
  assert not failures,failures
  print('PASS: add / edit / persist / favorite / delete / profiles / compare / auth dialog / mobile layout')
  browser.close()
