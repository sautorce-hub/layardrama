#!/usr/bin/env python3
"""Test 3 endpoint pemutar untuk semua provider aktif LayarDrama.
Meniru logika player asli (src/services/dramaProviders.ts):
- allepisode: coba idParam book_id lalu id; path /allepisode lalu /episodes
- stream: coba idParam book_id lalu id; path /stream lalu /stream_plain
- stream dianggap playable kalau ada URL video (http... atau path proxy
  /api/... yang mengarah ke m3u8/mp4/hls/proxy), dari banyak kemungkinan key.
Output: /tmp/provider_check_results.tsv (tanpa URL/key sensitif).
"""
import json, time, urllib.request, urllib.parse, urllib.error

BASE = "https://layar-drama.xyz"
TIMEOUT = 25
TESTS_FILE = "/var/www/layardrama/scripts/player-test-dramas.tsv"
RESULTS_FILE = "/tmp/player-check-results.tsv"

# Uji film (movie provider, router sendiri — bukan /api/mola):
# LK21: /api/lk21/detail, /episodes, /stream (slug + episode)
# LookSeries: /api/lookseries/detail, /allepisode, /stream (book_id + episode + chapter_id)
MOVIE_TESTS = [
    {"name": "LK21", "detail": "/api/lk21/detail?slug=the-secret-contract-of-the-witch-2025",
     "eps": "/api/lk21/episodes?slug=the-secret-contract-of-the-witch-2025",
     "stream": "/api/lk21/stream?slug=the-secret-contract-of-the-witch-2025&episode=1",
     "title": "The Secret Contract of the Witch (2025)"},
    {"name": "LookSeries", "detail": "/api/lookseries/detail?book_id=1293631773",
     "eps": "/api/lookseries/allepisode?book_id=1293631773",
     "stream": "/api/lookseries/stream?book_id=1293631773&episode=1&chapter_id=6343178",
     "title": "Maxton Hall: The World Between Us - Season 3"},
]

API_ID = {
 "DramaBoxV2":"dramaboxv2","NetShort":"netshort","AnyReel":"anyreel","MeloLoV2":"melolo",
 "DramaOra":"dramaora","MeloShort":"meloshort","PetaDrama":"petadrama","RadReels":"radreels",
 "DramaVerse":"dramaverse","KalosTV":"kalostv","StardustTV":"stardust","StarShort":"starshort",
 "DramaBite":"dramabite","LoveShots":"loveshots","MyDrama":"mydrama","ShotShort":"shotshort",
 "MoboReels":"moboreels","BlinkDrama":"blinkdrama","WeTV":"wetv","CubeTV":"cubetv",
 "MicroDrama":"microdrama","FlareFlow":"flareflow","FunDrama":"fundrama","FreeShort":"freeshort",
 "ToonShort":"toonshort","HappyShort":"happyshort","DramaDash":"dramadash",
 "StoryReelV2":"storyreel_v2","VibeShortV2":"vibeshort_v2","FlickReels":"flickreels",
 "DramaWave":"dramawave","FreeReels":"freereels","PineDrama":"pinedrama",
 "ShortMaxV2":"shortmax_v2","FlexTV":"flextv","Vigloo":"vigloo","DotDrama":"dotdrama",
 "iDramaV2":"idramav2","GoodShort":"goodshort","ReelShortV2":"reelshortv2",
 "JoyReels":"joyreels","SodaReels":"sodareels","BonusTV":"bonustv","iQIYI":"iqiyi",
 "AudioToon":"audiotoon","Playlet":"playlet","MomeShort":"momeshort","StoReel":"storeel",
 "MyMuse":"mymuse","HuangDou":"huangdou","MoreShort":"moreshort","DramaRush":"dramarush",
 "Shortswave":"shortswave","Relala":"relala","SixthShort":"sixthshort","SnackShort":"snackshort",
 "Soreel":"soreel","StarReel":"stareel","StoryGo":"storygo","MiniShort":"minishort",
 "Shorten":"shorten","Velolo":"velolo","ReelPine":"reelpine","DynastyShorts":"dynastyshorts",
 "DramaShorts":"dramashorts","TallFlix":"tallflix","Qlax":"qlax","Shortical":"shortical",
 "LuziCine":"luzicine","ZebraShort":"zebrashort","DrakorID":"drakorid",
 "DrachinReborn":"drachinreborn","DramaQueen":"dramaqueen","Ansflix":"ansflix",
 "LupaCine":"lupacine","ReelLife":"reellife","Bstation":"bstation","Anichin":"anichin",
 "DonghuaQueen":"donghuaqueen","Samehadaku":"samehadaku","AnimeX":"animex","WinkNovel":"winknovel",
}

def get(path):
    url = BASE + path
    t0 = time.time()
    req = urllib.request.Request(url, headers={"User-Agent": "LayarDrama-PlayerCheck/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            return r.status, time.time() - t0, r.read()
    except urllib.error.HTTPError as e:
        try:
            body = e.read()
        except Exception:
            body = b""
        return e.code, time.time() - t0, body
    except Exception as e:
        return 0, time.time() - t0, ("ERR:" + type(e).__name__ + " " + str(e)).encode()

def parse_json(body):
    try:
        return json.loads(body.decode("utf-8", "replace"))
    except Exception:
        return None

def err_text(j, body):
    if isinstance(j, dict):
        for k in ("error", "message", "msg", "reason"):
            v = j.get(k)
            if isinstance(v, str) and v and v.lower() not in ("berhasil", "success", "ok"):
                return v[:120].replace("\n", " ")
        d = j.get("data")
        if isinstance(d, dict):
            for k in ("error", "message"):
                v = d.get(k)
                if isinstance(v, str) and v:
                    return v[:120].replace("\n", " ")
    return ""

def find_episodes(j):
    def scan(node, depth=0):
        if depth > 3:
            return []
        if isinstance(node, list):
            return node
        if isinstance(node, dict):
            for key in ("episodes", "list", "items", "data"):
                v = node.get(key)
                if isinstance(v, list) and v:
                    return v
            for key in ("data",):
                v = node.get(key)
                if isinstance(v, dict):
                    r = scan(v, depth + 1)
                    if r:
                        return r
        return []
    return scan(j)

def chapter_id(ep):
    if isinstance(ep, dict):
        for k in ("chapterId", "chapter_id", "chapterid", "episodeId", "episode_id", "eid", "vid", "id"):
            v = ep.get(k)
            if v:
                return str(v)
    return ""

URL_KEYS = ("playUrl", "play_url", "url", "videoUrl", "video_url", "streamUrl", "stream_url",
            "directUrl", "direct_url", "hlsUrl", "hls_url", "m3u8Url", "m3u8_url",
            "mp4Url", "mp4_url", "src", "fileUrl", "proxyUrl", "raw_url", "backup_url")
IMG_EXT = (".jpg", ".jpeg", ".png", ".webp", ".heic", ".gif", ".svg", ".avif")

def is_video_url(v):
    if not isinstance(v, str) or not v:
        return False
    low = v.lower()
    if any(low.split("?")[0].endswith(e) for e in IMG_EXT):
        return False
    if v.startswith("http://") or v.startswith("https://"):
        return True
    if v.startswith("/api/"):
        return True
    return False

def playurl_present(j):
    if not isinstance(j, dict):
        return False
    roots = [j]
    if isinstance(j.get("data"), dict):
        roots.append(j["data"])
    for root in roots:
        for k in URL_KEYS:
            if is_video_url(root.get(k)):
                return True
        for arr_key in ("qualities", "streams", "streamList", "videos", "videoList", "cdnList"):
            arr = root.get(arr_key)
            if isinstance(arr, dict):
                for v in arr.values():
                    if is_video_url(v):
                        return True
            elif isinstance(arr, list):
                for it in arr:
                    if isinstance(it, dict):
                        for k in URL_KEYS:
                            if is_video_url(it.get(k)):
                                return True
                    elif is_video_url(it):
                        return True
        for srv_key in ("servers", "serverList", "mirrors"):
            arr = root.get(srv_key)
            if isinstance(arr, list):
                for it in arr:
                    if isinstance(it, dict):
                        for k in URL_KEYS:
                            if is_video_url(it.get(k)):
                                return True
    return False

def try_allepisode(api, book_id, slug):
    """Coba /allepisode lalu /episodes, idParam book_id lalu id. Return (http, secs, eps, ch, err, used)."""
    for path in ("/allepisode", "/episodes"):
        for param in ("book_id", "id"):
            q = {param: book_id, "lang": "id_ID"}
            st, dt, body = get("/api/mola/%s%s?%s" % (api, path, urllib.parse.urlencode(q)))
            j = parse_json(body)
            eps = find_episodes(j)
            if st == 200 and eps:
                return st, dt, eps, chapter_id(eps[0]), "", f"{path}?{param}"
            last = (st, dt, body, j)
    st, dt, body, j = last
    return st, dt, [], "", err_text(j, body), "allepisode?book_id"

def try_stream(api, book_id, slug, ch):
    """Coba /stream lalu /stream_plain, idParam book_id lalu id."""
    for path in ("/stream", "/stream_plain"):
        for param in ("book_id", "id"):
            q = {param: book_id, "episode": "1", "codec": "h264", "lang": "id_ID"}
            if ch:
                q["chapter_id"] = ch
            st, dt, body = get("/api/mola/%s%s?%s" % (api, path, urllib.parse.urlencode(q)))
            j = parse_json(body)
            if st == 200 and playurl_present(j):
                return st, dt, True, "", f"{path}?{param}"
            last = (st, dt, body, j)
    st, dt, body, j = last
    return st, dt, False, err_text(j, body), "stream?book_id"

def main():
    rows = []
    with open(TESTS_FILE) as f:
        tests = [line.rstrip("\n").split("|") for line in f if line.strip()]
    for provider, book_id, slug, title, _score in tests:
        api = API_ID.get(provider)
        if not api:
            rows.append([provider, title, slug, "NO_API_MAP", "", "", "", "", "", "", "", "FAIL"])
            print(f"FAIL {provider}: NO API MAP", flush=True)
            continue
        st, dt, body = get(f"/api/drama/resolve?provider={urllib.parse.quote(provider)}&slug={urllib.parse.quote(slug)}")
        j = parse_json(body)
        ok_flag = bool(isinstance(j, dict) and j.get("ok") is True)
        res = f"{st}/{dt:.1f}s"
        res_ok = (st == 200 and ok_flag)
        res_err = "" if res_ok else err_text(j, body)
        st2, dt2, eps, ch, ep_err, ep_used = try_allepisode(api, book_id, slug)
        ep = f"{st2}/{dt2:.1f}s"
        ep_ok = (st2 == 200 and len(eps) > 0)
        if ep_ok and ch:
            st3, dt3, pu, st_err, st_used = try_stream(api, book_id, slug, ch)
            st_s = f"{st3}/{dt3:.1f}s"
            st_ok = (st3 == 200 and pu)
            st_play = "YA" if pu else "TIDAK"
        else:
            st_s, st_ok, st_err, st_play = "-/skipped", False, "allepisode gagal / tanpa chapterId", "-"
        verdict = "PASS" if (res_ok and ep_ok and st_ok) else "FAIL"
        rows.append([provider, title, slug, res, str(len(eps)), ep, st_s, st_play, res_err, ep_err, st_err, verdict])
        print(f"{verdict} {provider}: resolve={res} ok={res_ok} eps={len(eps)} {ep} stream={st_s} playUrl={st_play}", flush=True)
    # --- Movie provider (LK21 / LookSeries) ---
    for mv in MOVIE_TESTS:
        st, dt, body = get(mv["detail"])
        j = parse_json(body)
        res = f"{st}/{dt:.1f}s"
        res_ok = (st == 200 and isinstance(j, dict) and j.get("ok") is True)
        res_err = "" if res_ok else err_text(j, body)
        st2, dt2, body2 = get(mv["eps"])
        j2 = parse_json(body2)
        eps = find_episodes(j2)
        ep = f"{st2}/{dt2:.1f}s"
        ep_ok = (st2 == 200 and len(eps) > 0)
        ep_err = "" if ep_ok else err_text(j2, body2)
        st3, dt3, body3 = get(mv["stream"])
        j3 = parse_json(body3)
        pu = playurl_present(j3)
        st_s = f"{st3}/{dt3:.1f}s"
        st_ok = (st3 == 200 and pu)
        st_err = "" if st_ok else err_text(j3, body3)
        verdict = "PASS" if (res_ok and ep_ok and st_ok) else "FAIL"
        rows.append([mv["name"], mv["title"], "-", res, str(len(eps)), ep, st_s, "YA" if pu else "TIDAK", res_err, ep_err, st_err, verdict])
        print(f"{verdict} {mv['name']}: detail={res} ok={res_ok} eps={len(eps)} {ep} stream={st_s} playUrl={'YA' if pu else 'TIDAK'}", flush=True)
    with open(RESULTS_FILE, "w") as f:
        f.write("provider\ttitle\tslug\tresolve\tep_count\tallepisode\tstream\tplayUrl\tresolve_err\tallepisode_err\tstream_err\tverdict\n")
        for r in rows:
            f.write("\t".join(str(x).replace("\t", " ") for x in r) + "\n")
    n_pass = sum(1 for r in rows if r[-1] == "PASS")
    print(f"PLAYER CHECK: {n_pass}/{len(rows)} PASS")
    return 0 if n_pass == len(rows) else 1

if __name__ == "__main__":
    raise SystemExit(main())
