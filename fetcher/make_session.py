"""يُشغَّل مرة واحدة على جهازك لإنشاء TG_SESSION. api_id/api_hash من https://my.telegram.org"""
from telethon.sync import TelegramClient
from telethon.sessions import StringSession
api_id = int(input("api_id: ")); api_hash = input("api_hash: ").strip()
with TelegramClient(StringSession(), api_id, api_hash) as c:   # يطلب الهاتف ثم رمز التحقق
    print("\nTG_SESSION=\n" + c.session.save())
