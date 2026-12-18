"""يجلب منشورات القناة ويحدّث data/posts.json (تراكمي، بدون تكرار).
المتغيرات: TG_API_ID, TG_API_HASH, TG_SESSION (من make_session.py), TG_CHANNEL (اختياري)."""
import asyncio, json, os, pathlib
from telethon import TelegramClient
from telethon.sessions import StringSession

OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "posts.json"
CHANNEL = os.environ.get("TG_CHANNEL", "gas_gaza1")

async def main():
    old = json.loads(OUT.read_text("utf-8")) if OUT.exists() else {"posts": []}
    posts = {p["id"]: p for p in old["posts"]}
    last = max(posts, default=0)
    async with TelegramClient(StringSession(os.environ["TG_SESSION"]),
                              int(os.environ["TG_API_ID"]), os.environ["TG_API_HASH"]) as c:
        # أول مرة: آخر 300 منشور. لاحقاً: الجديد فقط.
        async for m in c.iter_messages(CHANNEL, min_id=last, limit=None if last else 300):
            if m.message:
                posts[m.id] = {"id": m.id, "date": m.date.isoformat(), "text": m.message}
    out = {"channel": CHANNEL, "posts": sorted(posts.values(), key=lambda p: p["id"])}
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), "utf-8")
    print(f"{len(out['posts'])} posts")

asyncio.run(main())
