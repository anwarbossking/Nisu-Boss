# NISU AI - লাইসেন্স সার্ভার + অ্যাডমিন প্যানেল

অ্যাপের Premium Key যাচাই করে (`POST /api/license/verify`) আর `admin.html` প্যানেল দিয়ে কী বানানো/বন্ধ/মেয়াদ বাড়ানো যায়।
শুধু Node.js লাগে (কোনো প্যাকেজ ইনস্টল নয়)।

## ১) Termux-এ চালানো (একই ফোনে)
```bash
cd ~
unzip -o /sdcard/Download/license-server.zip
cd license-server
bash start-termux.sh
```
প্রথমবার অ্যাডমিন পাসওয়ার্ড চাইবে। তারপর ফোনের ব্রাউজারে খুলুন: `http://127.0.0.1:3000/`

অ্যাপে (লক স্ক্রিনের "Server URL" বা `PremiumGate.DEFAULT_SERVER_URL`): `http://127.0.0.1:3000`
(নতুন অ্যাপ বিল্ডে শুধু 127.0.0.1 এ HTTP চলে; বাকি সব HTTPS)।

> Termux বন্ধ হলে সার্ভারও বন্ধ। তখন যাদের কী আগে একবার চালু হয়েছে তারা অফলাইনে মেয়াদ পর্যন্ত চলে, কিন্তু নতুন কী চালু হবে না।

## ২) অন্য মানুষকে কী বিক্রি করলে: পাবলিক HTTPS সার্ভার লাগবে
- সবচেয়ে সহজ: যেকোনো Node হোস্টিং (VPS, Render, Railway, Fly.io ইত্যাদি) এ এই ফোল্ডার তুলে `node server.js`।
  এনভায়রনমেন্ট: `ADMIN_PASSWORD=...`, `TRUST_PROXY=1`, `DATA_DIR=/পার্সিস্টেন্ট/ডিস্ক/পথ` (ডেটা না হারাতে স্থায়ী ডিস্ক দরকার)।
- অথবা Termux + Cloudflare Tunnel: `pkg install cloudflared` তারপর `cloudflared tunnel --url http://localhost:3000` (https ঠিকানা দেয়, ফ্রি রানে প্রতিবার বদলায়)।
- পাওয়া ঠিকানা (যেমন `https://license.example.com`) অ্যাপের `DEFAULT_SERVER_URL` এ বসিয়ে আবার বিল্ড করুন।

## অ্যাডমিন প্যানেল
ড্যাশবোর্ড, কী তালিকা (খোঁজা, বন্ধ/চালু, +দিন, ডিভাইস সরানো, এডিট, মুছা, CSV), নতুন কী (একসঙ্গে ২০০টি, মেয়াদ/ডিভাইস লিমিট/প্ল্যান/নোট), অ্যাক্টিভিটি লগ, যোগাযোগের লেখা, পাসওয়ার্ড বদল।

## নিয়ম
- কী দেখতে `NISU-XXXX-XXXX-XXXX`। মেয়াদ শুরু হয় **প্রথম অ্যাক্টিভেশন** থেকে (লাইফটাইম হলে কখনো শেষ হয় না)।
- ডিভাইস লিমিট পূর্ণ হলে নতুন ফোন ঢুকতে পারে না; প্যানেল থেকে ডিভাইস সরালে আবার ঢুকবে।
- কী বন্ধ/মুছলে চালু ফোন সর্বোচ্চ ~৪৫ সেকেন্ডে লক হয় (অ্যাপ এতটা সময় পরপর যাচাই করে)।
- ডেটা থাকে `data/licenses.json` এ: এটার ব্যাকআপ রাখুন, আর কাউকে দেবেন না।
- অ্যাডমিন লগইনে ভুল পাসওয়ার্ড ১৫ মিনিটে ৮ বারের বেশি দেওয়া যায় না।

## ৩) Cloudflare দিয়ে পাবলিক HTTPS (ফ্রি, নিজের মেশিনে চলে)
আপনার Cloudflare অ্যাকাউন্টে একটি ডোমেইন থাকতে হবে (যেমন `example.com`), যেটার DNS Cloudflare-এ।

1. `cloudflared` ইনস্টল করুন, তারপর লগইন: `cloudflared tunnel login`
2. টানেল বানান: `cloudflared tunnel create nisu-license` (একটা UUID ও JSON ফাইলের পথ দেখাবে)
3. DNS যোগ করুন: `cloudflared tunnel route dns nisu-license license.example.com`
4. `cloudflared-config.example.yml` কপি করুন `~/.cloudflared/config.yml` নামে, `TUNNEL_ID`, JSON-এর পথ আর hostname বদলান।
5. চালান: `ADMIN_PASSWORD='শক্ত-পাসওয়ার্ড' bash start-cloudflare.sh`
6. অ্যাপে `DEFAULT_SERVER_URL = "https://license.example.com"` বসিয়ে আবার বিল্ড করুন।

- সার্ভার `127.0.0.1`-এ চলে, সরাসরি ইন্টারনেট থেকে ঢোকা যায় না; শুধু Cloudflare-এর টানেল দিয়ে।
- `TRUST_PROXY=1` শুধু Cloudflare/টানেলের পেছনে রাখুন। সরাসরি খোলা থাকলে যে কেউ IP জাল করে রেট-লিমিট এড়াতে পারবে।
- `data/licenses.json` নিয়মিত ব্যাকআপ নিন। এটা হারালে সব কী হারিয়ে যাবে।
- মেশিন বন্ধ থাকলে সার্ভারও বন্ধ থাকবে। ২৪/৭ চালাতে একটা সবসময় চালু থাকা মেশিন (ছোট VPS বা Raspberry Pi) ব্যবহার করুন।

> Cloudflare Workers-এ সরাসরি চলবে না, কারণ এটা Node `fs` ব্যবহার করে আর ফাইলে ডেটা রাখে। Workers-এ চালাতে হলে D1/KV-তে পুনর্লিখন লাগবে।
