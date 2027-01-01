// The guides at /learn and, in Hindi, at /hi/learn. Plain text: a line starting with "- " is a list item.
// Figures in the charges guide come from web/src/engine/charges.ts; worker/test/site.test.ts checks them.
import { cta, esc, layout, type Lang } from "./html";

interface Text { title: string; short: string; description: string; intro: string; parts: [heading: string, ...lines: string[]][] }
export interface Guide { slug: string; en: Text; hi: Text; go: [path: string, en: string, hi: string][] }
export const GUIDES_UPDATED = "2027-01-01";

export const GUIDES: Guide[] = [
  {
    slug: "stop-loss",
    go: [["/app/size", "Work out how many shares fit", "देखें कितने शेयर सही रहेंगे"], ["/lists/calmest-shares", "Shares that move least in a day", "सबसे कम हिलने वाले शेयर"]],
    en: {
      title: "What is a stop-loss, and where should you put it?", short: "Stop-loss", description: "A stop-loss is the price at which you accept you were wrong and sell. How to choose it, with an example in rupees, and when it doesn't protect you.",
      intro: "A stop-loss is a price you choose before you buy. If the share falls to it, you sell and take a small loss instead of a large one. On Tudumm we call it the Safe price.",
      parts: [
        ["An example", "You buy a share at ₹500 and set your stop-loss at ₹475. If the price falls to ₹475, you sell. With 100 shares you lose ₹2,500 plus charges. Without the stop-loss, a fall to ₹400 would cost you ₹10,000."],
        ["Where to put it", "Put it where the price would show that your reason for buying was wrong, not at a round number you would like to lose.", "- Below a recent low: if the price falls under the last place where buyers stepped in, they are gone.", "- Outside the usual daily swing: if a share normally travels ₹12 a day, a stop-loss ₹5 away will be hit by noise. Two to three times the usual daily swing is a common choice.", "- Below an average price that the trend has been respecting, such as the 50-day average."],
        ["Then choose how many shares", "Decide the loss you can accept first, for example ₹2,000. Divide it by the distance to your stop-loss. At ₹25 a share, that is 80 shares. A wider stop-loss means fewer shares, not a bigger loss."],
        ["When it doesn't protect you", "- Gaps: bad news overnight can open the share far below your stop-loss. You are then sold at the opening price.", "- Shares locked at their daily limit: there may be no buyer at all.", "- A limit order can be skipped if the price falls fast. A market order sells, but at whatever price is there."],
        ["The mistake that costs most", "Moving the stop-loss lower when the price comes near it. That turns a small, planned loss into an open-ended one. Move it only in your favour."],
      ],
    },
    hi: {
      title: "स्टॉप-लॉस क्या है और इसे कहाँ लगाएँ?", short: "स्टॉप-लॉस", description: "स्टॉप-लॉस वह भाव है जहाँ आप मान लेते हैं कि सौदा गलत था और बेच देते हैं। रुपयों के उदाहरण के साथ समझें कि इसे कहाँ लगाएँ।",
      intro: "स्टॉप-लॉस वह भाव है जिसे आप शेयर खरीदने से पहले तय करते हैं। भाव वहाँ तक गिरे तो आप बेच देते हैं, ताकि नुकसान छोटा रहे। Tudumm पर हम इसे Safe भाव कहते हैं।",
      parts: [
        ["एक उदाहरण", "आपने ₹500 पर शेयर खरीदा और स्टॉप-लॉस ₹475 रखा। भाव ₹475 पर आया तो आप बेच देंगे। 100 शेयर पर ₹2,500 और शुल्क का नुकसान होगा। स्टॉप-लॉस के बिना भाव ₹400 तक गिरता तो नुकसान ₹10,000 होता।"],
        ["इसे कहाँ लगाएँ", "वहाँ लगाएँ जहाँ पहुँचकर भाव यह दिखा दे कि खरीदने की आपकी वजह गलत थी।", "- हाल के सबसे निचले भाव से थोड़ा नीचे।", "- रोज़ की सामान्य हलचल से बाहर: अगर शेयर रोज़ ₹12 ऊपर-नीचे होता है, तो ₹5 दूर का स्टॉप-लॉस बिना वजह लग जाएगा। सामान्य हलचल का दो से तीन गुना आम चुनाव है।", "- ऐसे औसत भाव से नीचे जिसे शेयर मानता आया है, जैसे 50 दिन का औसत।"],
        ["फिर तय करें कितने शेयर लेने हैं", "पहले तय करें कि कितना नुकसान सह सकते हैं, जैसे ₹2,000। इसे खरीद भाव और स्टॉप-लॉस के अंतर से भाग दें। अंतर ₹25 हो तो 80 शेयर। स्टॉप-लॉस दूर हो तो शेयर कम लें।"],
        ["यह कब नहीं बचाता", "- रात में बुरी खबर आए तो शेयर सुबह आपके स्टॉप-लॉस से काफ़ी नीचे खुल सकता है।", "- शेयर दिन की निचली सीमा पर अटक जाए तो खरीदार ही नहीं मिलता।", "- भाव बहुत तेज़ गिरे तो लिमिट ऑर्डर छूट सकता है।"],
        ["सबसे महँगी गलती", "भाव पास आने पर स्टॉप-लॉस को और नीचे कर देना। इससे छोटा, तय नुकसान बड़ा बन जाता है। इसे केवल अपने फ़ायदे की दिशा में बढ़ाएँ।"],
      ],
    },
  },
  {
    slug: "position-size",
    go: [["/app/size", "Open the position size calculator", "कैलकुलेटर खोलें"]],
    en: {
      title: "How many shares should you buy? Position size made simple", short: "How many shares to buy", description: "Work out how many shares to buy from the loss you can accept, not from the money you have. A three-step method with an example in rupees.",
      intro: "Most people ask “how much can I buy?”. The safer question is “how much can I lose?”. The answer tells you how many shares to buy.",
      parts: [
        ["Three steps", "- Choose the most you will lose on one trade. Many careful traders use 1% of their trading money or less.", "- Find the loss on one share: your buying price minus your stop-loss price.", "- Divide the first number by the second."],
        ["An example", "You have ₹2,00,000 and accept a 1% loss: ₹2,000. You want to buy at ₹800 with a stop-loss at ₹768, so you risk ₹32 a share. ₹2,000 ÷ ₹32 = 62 shares. They cost ₹49,600, and a stop-loss exit loses about ₹2,000 before charges."],
        ["Why 1%", "Ten losses in a row happen to everyone sooner or later. At 1% each, they cost about 10% of your money. At 10% each, they cost about 65%, and you then need to nearly triple what is left to get back to where you began."],
        ["Check two more things", "- The cost of the shares: a close stop-loss can suggest more shares than you can pay for.", "- Everything you own together: five bank shares are closer to one large trade than to five small ones."],
        ["Futures and options", "These come in fixed lots, so you can't buy a smaller number. If one lot risks more than your limit, the right number of lots is zero."],
      ],
    },
    hi: {
      title: "कितने शेयर खरीदें? सौदे का सही आकार", short: "कितने शेयर खरीदें", description: "कितने शेयर खरीदने हैं, यह अपने पैसे से नहीं, उस नुकसान से तय करें जो आप सह सकते हैं। तीन आसान कदम, रुपयों के उदाहरण के साथ।",
      intro: "ज़्यादातर लोग पूछते हैं “मैं कितना खरीद सकता हूँ?”। बेहतर सवाल है “मैं कितना नुकसान सह सकता हूँ?”। इसी से पता चलता है कि कितने शेयर लेने हैं।",
      parts: [
        ["तीन कदम", "- तय करें कि एक सौदे में ज़्यादा से ज़्यादा कितना नुकसान सहेंगे। कई सावधान ट्रेडर अपने ट्रेडिंग के पैसे का 1% या उससे कम रखते हैं।", "- एक शेयर पर नुकसान निकालें: खरीद भाव में से स्टॉप-लॉस घटाएँ।", "- पहली रकम को दूसरी से भाग दें।"],
        ["एक उदाहरण", "आपके पास ₹2,00,000 हैं और आप 1% यानी ₹2,000 का नुकसान सह सकते हैं। खरीद भाव ₹800 और स्टॉप-लॉस ₹768 है, यानी एक शेयर पर ₹32 का जोखिम। ₹2,000 ÷ ₹32 = 62 शेयर। इनकी कीमत ₹49,600 होगी।"],
        ["1% ही क्यों", "लगातार दस नुकसान कभी न कभी सबको होते हैं। हर बार 1% हो तो कुल लगभग 10% पैसा जाता है। हर बार 10% हो तो लगभग 65% चला जाता है, और वापस आने के लिए बचे पैसे को लगभग तीन गुना करना पड़ता है।"],
        ["दो बातें और देखें", "- शेयरों की कुल कीमत: स्टॉप-लॉस बहुत पास हो तो हिसाब आपके पैसे से ज़्यादा शेयर बता सकता है।", "- सारे शेयर साथ में: पाँच बैंकों के शेयर पाँच छोटे सौदे नहीं, लगभग एक बड़ा सौदा हैं।"],
        ["फ्यूचर और ऑप्शन", "ये तय लॉट में मिलते हैं। एक लॉट का जोखिम भी आपकी सीमा से ज़्यादा हो, तो सही संख्या शून्य है।"],
      ],
    },
  },
  {
    slug: "share-trading-charges",
    go: [["/app/charges", "Work out the charges on your trade", "अपने सौदे का शुल्क निकालें"]],
    en: {
      title: "Share trading charges in India: STT, GST, stamp duty and brokerage", short: "Charges and taxes on a trade", description: "What you really pay when you buy and sell shares in India: brokerage, STT, exchange charges, GST, stamp duty and the depository fee, with a worked example.",
      intro: "Every trade costs something, even when your broker charges no brokerage. You start each trade slightly behind, and the price must rise a little before you are even.",
      parts: [
        ["What you pay", "- Brokerage: your broker's fee. Many low-cost brokers charge nothing on shares you keep overnight and about ₹20 an order on everything else.", "- STT (securities transaction tax): 0.1% when you buy and 0.1% when you sell shares you keep overnight. For shares bought and sold on the same day, 0.025% on the sale only.", "- Exchange charge: 0.00307% of the value on NSE.", "- SEBI fee: 0.0001%.", "- GST: 18% of the brokerage, the exchange charge and the SEBI fee.", "- Stamp duty: 0.015% on buying, or 0.003% for same-day trades.", "- Depository fee: about ₹15 each time you sell shares you held, whatever the number."],
        ["An example", "You buy 100 shares at ₹500, keep them for a month and sell at ₹510. You made ₹1,000 before charges. STT is ₹101, stamp duty ₹7.50, the depository fee ₹15.34 and the rest under ₹4. In all, about ₹128. You keep about ₹872."],
        ["Why it matters for small, frequent trades", "Charges are small once and large when repeated. Someone who buys and sells ₹50,000 of shares on the same day with a ₹20 brokerage pays about ₹65 each time. Doing that every trading day costs about ₹16,000 a year, whether the trades win or lose."],
        ["Income tax is separate", "Profits are also taxed as income or capital gains. That depends on how long you held the shares and on your own situation, so ask an accountant."],
        ["These rates can change", "They were checked on 31 December 2026. Taxes usually change on 1 April, after the budget. Your broker's contract note shows exactly what you paid."],
      ],
    },
    hi: {
      title: "शेयर खरीदने-बेचने पर कितना शुल्क लगता है? STT, GST, स्टांप ड्यूटी", short: "सौदे पर शुल्क और टैक्स", description: "भारत में शेयर खरीदने-बेचने पर असल में क्या-क्या देना पड़ता है: ब्रोकरेज, STT, एक्सचेंज शुल्क, GST, स्टांप ड्यूटी और डिपॉज़िटरी शुल्क, उदाहरण के साथ।",
      intro: "हर सौदे में कुछ खर्च होता है, चाहे ब्रोकर ब्रोकरेज न ले। इसलिए बराबरी पर आने के लिए भी भाव को थोड़ा बढ़ना पड़ता है।",
      parts: [
        ["आप क्या देते हैं", "- ब्रोकरेज: ब्रोकर की फ़ीस। कई सस्ते ब्रोकर रात भर रखे शेयरों पर कुछ नहीं लेते और बाकी पर लगभग ₹20 प्रति ऑर्डर लेते हैं।", "- STT: रात भर रखे शेयरों पर खरीदते समय 0.1% और बेचते समय 0.1%। उसी दिन खरीदे-बेचे शेयरों पर केवल बेचते समय 0.025%।", "- एक्सचेंज शुल्क: NSE पर कीमत का 0.00307%।", "- SEBI शुल्क: 0.0001%।", "- GST: ब्रोकरेज, एक्सचेंज और SEBI शुल्क पर 18%।", "- स्टांप ड्यूटी: खरीदने पर 0.015%, उसी दिन के सौदे पर 0.003%।", "- डिपॉज़िटरी शुल्क: रखे हुए शेयर बेचने पर हर बार लगभग ₹15।"],
        ["एक उदाहरण", "आपने ₹500 पर 100 शेयर खरीदे और एक महीने बाद ₹510 पर बेचे। शुल्क से पहले ₹1,000 का फ़ायदा हुआ। STT ₹101, स्टांप ड्यूटी ₹7.50, डिपॉज़िटरी शुल्क ₹15.34 और बाकी ₹4 से कम। कुल लगभग ₹128। आपके पास लगभग ₹872 बचे।"],
        ["बार-बार के छोटे सौदों पर असर", "कोई रोज़ ₹50,000 के शेयर उसी दिन खरीदे-बेचे और ₹20 ब्रोकरेज दे, तो हर बार लगभग ₹65 लगते हैं। साल भर में यह लगभग ₹16,000 हो जाता है, चाहे सौदे जीतें या हारें।"],
        ["आयकर अलग है", "फ़ायदे पर आयकर भी लगता है। यह इस पर निर्भर है कि शेयर कितने समय रखे और आपकी स्थिति क्या है। इसके लिए अकाउंटेंट से पूछें।"],
        ["दरें बदल सकती हैं", "ये दरें 31 दिसंबर 2026 को जाँची गई थीं। टैक्स अक्सर बजट के बाद 1 अप्रैल से बदलते हैं। असली खर्च आपके ब्रोकर के कॉन्ट्रैक्ट नोट में लिखा होता है।"],
      ],
    },
  },
  {
    slug: "put-call-ratio",
    go: [["/app/segments?segment=fno", "See the ratio for NIFTY and 52 more", "NIFTY और 52 दूसरों का अनुपात देखें"], ["/learn/max-pain", "What is max pain?", "मैक्स पेन क्या है?"]],
    en: {
      title: "Put-call ratio (PCR): what it means and how to read it", short: "Put-call ratio", description: "The put-call ratio compares open put options with open call options. What a high or low PCR suggests, a worked example, and why it is a weak signal alone.",
      intro: "The put-call ratio, or PCR, divides the number of open put options by the number of open call options. It gives a rough idea of how option traders are positioned.",
      parts: [
        ["First, calls and puts", "A call option gains when the price rises. A put option gains when it falls. Each has a buyer and a seller, and they want opposite things."],
        ["How it is worked out", "PCR = open puts ÷ open calls. If NIFTY has 1.2 crore open puts and 1 crore open calls, its PCR is 1.2."],
        ["How people read it", "- Above about 1.2: many puts are open. In India this is often read as supportive, because large traders usually sell puts when they don't expect a fall.", "- Around 0.8 to 1.2: nothing unusual.", "- Below about 0.8: many calls are open, often sold by traders who don't expect a rise."],
        ["Why two people can read it in opposite ways", "The number counts open options, not who started them. Many open puts can mean that buyers fear a fall, or that sellers are confident there won't be one. That is why the direction of change, with the price, says more than the level."],
        ["How to use it", "Use it as one check among several. At the extremes it can warn that a crowd is leaning one way. Alone, it doesn't tell you when to buy or sell. And the levels differ from share to share, so compare a share with its own past."],
      ],
    },
    hi: {
      title: "पुट-कॉल रेशियो (PCR) क्या है और इसे कैसे पढ़ें?", short: "पुट-कॉल रेशियो", description: "पुट-कॉल रेशियो खुले पुट ऑप्शन की तुलना खुले कॉल ऑप्शन से करता है। ज़्यादा या कम PCR का मतलब, उदाहरण, और यह अकेला काफ़ी क्यों नहीं।",
      intro: "पुट-कॉल रेशियो यानी PCR, खुले पुट ऑप्शन की संख्या को खुले कॉल ऑप्शन की संख्या से भाग देने पर मिलता है। इससे मोटा अंदाज़ा मिलता है कि ऑप्शन ट्रेडर किस ओर हैं।",
      parts: [
        ["पहले कॉल और पुट समझें", "कॉल ऑप्शन को भाव बढ़ने से फ़ायदा होता है, पुट ऑप्शन को भाव गिरने से। हर ऑप्शन में एक खरीदार और एक बेचने वाला होता है, और दोनों उल्टी बात चाहते हैं।"],
        ["हिसाब", "PCR = खुले पुट ÷ खुले कॉल। NIFTY में 1.2 करोड़ पुट और 1 करोड़ कॉल खुले हों तो PCR 1.2 है।"],
        ["लोग इसे कैसे पढ़ते हैं", "- लगभग 1.2 से ऊपर: बहुत पुट खुले हैं। भारत में इसे अक्सर सहारे का संकेत माना जाता है, क्योंकि बड़े ट्रेडर गिरावट की उम्मीद न होने पर पुट बेचते हैं।", "- 0.8 से 1.2: कुछ खास नहीं।", "- लगभग 0.8 से नीचे: बहुत कॉल खुले हैं, जिन्हें अक्सर वे बेचते हैं जिन्हें तेज़ी की उम्मीद नहीं।"],
        ["दो लोग उल्टा मतलब क्यों निकालते हैं", "यह संख्या केवल खुले ऑप्शन गिनती है, यह नहीं बताती कि सौदा किसने शुरू किया। ज़्यादा पुट का मतलब डर भी हो सकता है और भरोसा भी। इसलिए स्तर से ज़्यादा उसका बदलाव, भाव के साथ, काम का है।"],
        ["इसका उपयोग", "इसे कई जाँचों में से एक मानें। अकेला PCR यह नहीं बताता कि कब खरीदें या बेचें। हर शेयर का सामान्य स्तर अलग होता है, इसलिए शेयर की तुलना उसके अपने पुराने स्तर से करें।"],
      ],
    },
  },
  {
    slug: "max-pain",
    go: [["/app/segments?segment=fno", "See today's max pain levels", "आज के मैक्स पेन स्तर देखें"], ["/learn/put-call-ratio", "What is the put-call ratio?", "पुट-कॉल रेशियो क्या है?"]],
    en: {
      title: "What is max pain in options, and does it work?", short: "Max pain", description: "Max pain is the price at which option buyers together would lose the most at expiry. How it is worked out, a small example, and how far to trust it.",
      intro: "Max pain is the price at which all option buyers together would receive the least money on expiry day. Some traders expect the price to drift towards it as expiry comes near.",
      parts: [
        ["How it is worked out", "Take each strike price in turn and suppose the share ends there. Add up what every open call and put would pay. The strike with the smallest total is max pain."],
        ["A small example", "A share has 60 open calls at ₹100 and 100 open puts at ₹110. If it ends at ₹100, each put pays ₹10: ₹1,000 in all. If it ends at ₹110, each call pays ₹10: ₹600 in all. ₹110 costs the sellers less, so max pain is ₹110."],
        ["Why the price might move towards it", "Option sellers are often large firms that buy and sell the share to stay balanced. Near expiry this can hold the price close to strikes with many open options. It is a tendency, not a rule."],
        ["When it is least useful", "- Early in the month: open options change every day, and max pain moves with them.", "- When there is real news: a result or a policy decision easily overpowers it.", "- In shares with few open options."],
        ["How to use it", "Look at how far the price is from max pain in the last day or two before expiry, and treat it as background. Don't place a trade because of it alone."],
      ],
    },
    hi: {
      title: "ऑप्शन में मैक्स पेन क्या है और क्या यह काम करता है?", short: "मैक्स पेन", description: "मैक्स पेन वह भाव है जहाँ एक्सपायरी पर ऑप्शन खरीदने वालों को कुल मिलाकर सबसे कम पैसा मिलता है। हिसाब, उदाहरण और इस पर कितना भरोसा करें।",
      intro: "मैक्स पेन वह भाव है जहाँ एक्सपायरी के दिन सभी ऑप्शन खरीदारों को कुल मिलाकर सबसे कम पैसा मिलेगा। कुछ ट्रेडर मानते हैं कि एक्सपायरी पास आने पर भाव इसकी ओर खिंचता है।",
      parts: [
        ["हिसाब कैसे होता है", "हर स्ट्राइक भाव को बारी-बारी लें और मानें कि शेयर वहीं बंद हुआ। देखें कि सभी खुले कॉल और पुट को कुल कितना देना पड़ेगा। जहाँ यह रकम सबसे कम हो, वही मैक्स पेन है।"],
        ["भाव इसकी ओर क्यों जा सकता है", "ऑप्शन बेचने वाले अक्सर बड़ी कंपनियाँ होती हैं, जो अपना जोखिम बराबर रखने के लिए शेयर खरीदती-बेचती रहती हैं। एक्सपायरी के पास इससे भाव उन स्ट्राइक के पास टिक सकता है जहाँ बहुत ऑप्शन खुले हैं। यह झुकाव है, नियम नहीं।"],
        ["यह कब कम काम आता है", "- महीने की शुरुआत में, क्योंकि खुले ऑप्शन रोज़ बदलते हैं।", "- जब बड़ी खबर हो, जैसे नतीजे या कोई नीति का फ़ैसला।", "- जिन शेयरों में कम ऑप्शन खुले हों।"],
        ["इसका उपयोग", "एक्सपायरी से एक-दो दिन पहले देखें कि भाव मैक्स पेन से कितना दूर है, और इसे केवल पृष्ठभूमि की जानकारी मानें। सिर्फ़ इसके भरोसे सौदा न करें।"],
      ],
    },
  },
  {
    slug: "open-interest",
    go: [["/app/segments?segment=fno", "See who is adding today", "देखें आज कौन जोड़ रहा है"], ["/learn/futures-and-options-risk", "The risks of futures and options", "फ्यूचर और ऑप्शन के जोखिम"]],
    en: {
      title: "Open interest: how to tell if buyers or sellers are adding", short: "Open interest", description: "Open interest is the number of futures or options contracts still open. Read it together with the price to see whether buyers or sellers are adding.",
      intro: "Open interest, or OI, is the number of futures or options contracts that are open right now. When it rises, new money is coming in. When it falls, people are closing their trades.",
      parts: [
        ["It is not the same as volume", "Volume counts every trade in the day. Open interest counts what is still open at the end. If you buy a future in the morning and sell it in the afternoon, volume goes up by two and open interest ends where it began."],
        ["Read it with the price", "- Price up, open interest up: buyers are adding. The rise has new money behind it.", "- Price down, open interest up: sellers are adding. The fall has new money behind it.", "- Price up, open interest down: sellers are leaving. They buy back to close, which lifts the price, often for a short time.", "- Price down, open interest down: buyers are leaving."],
        ["An example", "A share's future rises 2% and open interest grows 8%. Buyers are adding. If the next day it rises another 1% but open interest drops 6%, that second rise came mostly from sellers giving up. It has less behind it."],
        ["What it can't tell you", "Every contract has one buyer and one seller, so open interest never shows that there are “more buyers”. It also changes for ordinary reasons around expiry, when people move to the next month. Compare the total across months, not one month alone."],
      ],
    },
    hi: {
      title: "ओपन इंटरेस्ट: कैसे पहचानें कि खरीदार जुड़ रहे हैं या बेचने वाले", short: "ओपन इंटरेस्ट", description: "ओपन इंटरेस्ट उन फ्यूचर या ऑप्शन सौदों की संख्या है जो अभी खुले हैं। इसे भाव के साथ पढ़ें और जानें कि खरीदार जुड़ रहे हैं या बेचने वाले।",
      intro: "ओपन इंटरेस्ट यानी OI, उन फ्यूचर या ऑप्शन सौदों की संख्या है जो अभी खुले हैं। यह बढ़े तो नया पैसा आ रहा है, घटे तो लोग सौदे बंद कर रहे हैं।",
      parts: [
        ["यह वॉल्यूम नहीं है", "वॉल्यूम दिन का हर सौदा गिनता है। ओपन इंटरेस्ट केवल वे सौदे गिनता है जो दिन के अंत में खुले रह गए।"],
        ["भाव के साथ पढ़ें", "- भाव ऊपर, OI ऊपर: खरीदार जुड़ रहे हैं। तेज़ी के पीछे नया पैसा है।", "- भाव नीचे, OI ऊपर: बेचने वाले जुड़ रहे हैं। गिरावट के पीछे नया पैसा है।", "- भाव ऊपर, OI नीचे: बेचने वाले निकल रहे हैं। वे सौदा बंद करने के लिए खरीदते हैं, जिससे भाव अक्सर थोड़े समय के लिए चढ़ता है।", "- भाव नीचे, OI नीचे: खरीदार निकल रहे हैं।"],
        ["एक उदाहरण", "किसी शेयर का फ्यूचर 2% बढ़ा और OI 8% बढ़ा: खरीदार जुड़ रहे हैं। अगले दिन भाव 1% और बढ़ा पर OI 6% घटा: यह तेज़ी ज़्यादातर बेचने वालों के हार मानने से आई। इसमें दम कम है।"],
        ["यह क्या नहीं बताता", "हर सौदे में एक खरीदार और एक बेचने वाला होता है, इसलिए OI यह नहीं दिखाता कि “खरीदार ज़्यादा हैं”। एक्सपायरी के पास लोग अगले महीने में जाते हैं, इसलिए सभी महीनों का कुल देखें।"],
      ],
    },
  },
  {
    slug: "200-day-moving-average",
    go: [["/lists/crossed-200-day-average", "Shares that just crossed it", "जिन शेयरों ने इसे अभी पार किया"], ["/lists/falling-trend", "Shares in a falling trend", "गिरते रुझान वाले शेयर"]],
    en: {
      title: "The 200-day moving average: what it tells you about a share", short: "200-day average", description: "The 200-day moving average is the average closing price of the last 200 trading days. How to read it with the 50-day average, and where it fails.",
      intro: "The 200-day moving average is the average closing price of the last 200 trading days, about ten months. It smooths out daily noise and shows the long-term direction.",
      parts: [
        ["How to read it", "- Price above it: people who bought in the past ten months are, on average, in profit. The long-term direction is up.", "- Price below it: they are, on average, at a loss.", "- Is the average itself rising or falling? A price above a falling average is less convincing."],
        ["With the 50-day average", "When the 50-day average rises above the 200-day one, people call it a golden cross. When it falls below, a death cross. Both confirm what has already happened: by then the price has usually moved a long way."],
        ["An example", "A share trades at ₹640. Its 50-day average is ₹610 and its 200-day average ₹555. Price above the 50-day, and the 50-day above the 200-day: a rising trend. If it falls to ₹600, the short-term trend has weakened but the long-term one is intact."],
        ["Where it fails", "- In a sideways market the price crosses it again and again, and each cross looks like a signal.", "- It is slow. In a crash, the price is far below it before the average has moved.", "- It knows nothing about the company's results or debts."],
        ["A sensible use", "Use it to decide which side to be on, not when to buy. Many long-term investors simply avoid adding to shares below a falling 200-day average."],
      ],
    },
    hi: {
      title: "200 दिन का मूविंग एवरेज: यह शेयर के बारे में क्या बताता है", short: "200 दिन का औसत", description: "200 दिन का मूविंग एवरेज पिछले 200 कारोबारी दिनों के बंद भाव का औसत है। इसे 50 दिन के औसत के साथ कैसे पढ़ें और यह कहाँ चूकता है।",
      intro: "200 दिन का मूविंग एवरेज पिछले 200 कारोबारी दिनों, यानी लगभग दस महीनों, के बंद भाव का औसत है। यह रोज़ की हलचल हटाकर लंबी दिशा दिखाता है।",
      parts: [
        ["इसे कैसे पढ़ें", "- भाव इससे ऊपर: पिछले दस महीनों में खरीदने वाले औसतन फ़ायदे में हैं। लंबी दिशा ऊपर की है।", "- भाव इससे नीचे: वे औसतन नुकसान में हैं।", "- औसत खुद बढ़ रहा है या घट रहा है? घटते औसत से ऊपर का भाव उतना भरोसेमंद नहीं।"],
        ["50 दिन के औसत के साथ", "50 दिन का औसत 200 दिन के औसत से ऊपर जाए तो उसे गोल्डन क्रॉस कहते हैं, नीचे जाए तो डेथ क्रॉस। दोनों वही पक्का करते हैं जो हो चुका है।"],
        ["एक उदाहरण", "शेयर ₹640 पर है, 50 दिन का औसत ₹610 और 200 दिन का ₹555। यह बढ़ता रुझान है। भाव ₹600 पर आए तो छोटी अवधि कमज़ोर हुई, पर लंबी दिशा अभी ठीक है।"],
        ["यह कहाँ चूकता है", "- जब बाज़ार एक दायरे में घूमता है, भाव इसे बार-बार पार करता है और हर बार संकेत जैसा लगता है।", "- यह धीमा है। तेज़ गिरावट में औसत हिलने से पहले ही भाव बहुत नीचे जा चुका होता है।", "- इसे कंपनी के नतीजों या कर्ज़ का कुछ पता नहीं।"],
        ["समझदारी से उपयोग", "इससे यह तय करें कि किस ओर रहना है, यह नहीं कि ठीक कब खरीदना है। कई लंबी अवधि के निवेशक घटते 200 दिन के औसत से नीचे वाले शेयरों में और पैसा नहीं डालते।"],
      ],
    },
  },
  {
    slug: "rsi",
    go: [["/app", "See live readings", "लाइव रीडिंग देखें"], ["/learn/200-day-moving-average", "The 200-day average", "200 दिन का औसत"]],
    en: {
      title: "RSI explained: what overbought and oversold really mean", short: "RSI", description: "RSI compares recent rises with recent falls on a scale of 0 to 100. What 70 and 30 mean, why strong shares stay above 70, and how to use it with a trend.",
      intro: "RSI, the relative strength index, compares the size of a share's recent rises with its recent falls. It runs from 0 to 100 and usually looks at 14 days.",
      parts: [
        ["The usual reading", "- Above 70 is called overbought: the price has risen fast.", "- Below 30 is called oversold: it has fallen fast.", "- Around 50, rises and falls have been about equal."],
        ["The common mistake", "Overbought doesn't mean “about to fall”. In a strong rise, RSI can stay above 70 for weeks while the price keeps going up. Selling only because RSI is at 72 often means leaving a good trend early. In the same way, a falling share can stay oversold for a long time."],
        ["Read it with the trend", "- In a rising trend, RSI often turns up again from around 40 to 50. That can mark the end of a dip.", "- In a falling trend, it often turns down again from around 50 to 60.", "- When the price makes a new high and RSI doesn't, the rise is losing speed. That is a warning, not a signal to sell."],
        ["An example", "A share in a clear rising trend drops for a week and its RSI goes from 68 to 44. The trend is intact and the rush has cooled. A careful trader waits for the price to turn up, then buys with a stop-loss below the low of the dip."],
        ["Its limits", "RSI is made only from past prices. It doesn't know about results, news or the wider market, and different settings give different answers."],
      ],
    },
    hi: {
      title: "RSI क्या है? ओवरबॉट और ओवरसोल्ड का असली मतलब", short: "RSI", description: "RSI हाल की बढ़त की तुलना हाल की गिरावट से करता है, 0 से 100 के पैमाने पर। 70 और 30 का मतलब, और मज़बूत शेयर 70 से ऊपर क्यों बने रहते हैं।",
      intro: "RSI यानी रिलेटिव स्ट्रेंथ इंडेक्स, शेयर की हाल की बढ़त की तुलना हाल की गिरावट से करता है। यह 0 से 100 के बीच होता है और आम तौर पर 14 दिन देखता है।",
      parts: [
        ["आम मतलब", "- 70 से ऊपर को ओवरबॉट कहते हैं: भाव तेज़ी से बढ़ा है।", "- 30 से नीचे को ओवरसोल्ड कहते हैं: भाव तेज़ी से गिरा है।", "- 50 के आसपास बढ़त और गिरावट लगभग बराबर रही।"],
        ["आम गलती", "ओवरबॉट का मतलब “अब गिरेगा” नहीं है। मज़बूत तेज़ी में RSI हफ़्तों तक 70 से ऊपर रह सकता है और भाव बढ़ता रहता है। इसी तरह गिरता शेयर लंबे समय तक ओवरसोल्ड रह सकता है।"],
        ["रुझान के साथ पढ़ें", "- बढ़ते रुझान में RSI अक्सर 40 से 50 के पास से फिर ऊपर मुड़ता है।", "- गिरते रुझान में यह अक्सर 50 से 60 के पास से फिर नीचे मुड़ता है।", "- भाव नया ऊँचा स्तर बनाए पर RSI न बनाए, तो तेज़ी धीमी पड़ रही है। यह चेतावनी है, बेचने का संकेत नहीं।"],
        ["एक उदाहरण", "बढ़ते रुझान वाला शेयर एक हफ़्ता गिरा और RSI 68 से 44 पर आया। रुझान अभी ठीक है और जल्दबाज़ी ठंडी हुई है। सावधान ट्रेडर भाव के ऊपर मुड़ने का इंतज़ार करता है और गिरावट के निचले भाव के नीचे स्टॉप-लॉस रखता है।"],
        ["इसकी सीमा", "RSI केवल पुराने भाव से बनता है। इसे नतीजों, खबरों या पूरे बाज़ार का पता नहीं होता।"],
      ],
    },
  },
  {
    slug: "futures-and-options-risk",
    go: [["/app/size", "Check what one lot can cost you", "देखें एक लॉट में कितना नुकसान हो सकता है"], ["/learn/position-size", "How many shares to buy", "कितने शेयर खरीदें"]],
    en: {
      title: "Futures and options: how they work and why most people lose", short: "Futures and options: the risks", description: "Futures and options in plain words, what you can lose with each, and what SEBI found: 9 in 10 individual traders lost money. Read this before your first trade.",
      intro: "Futures and options let you trade a large value with a small deposit. That makes gains bigger and losses bigger. SEBI, the market regulator, studied individual traders in equity futures and options and found that about 9 in 10 lost money in the year to March 2025.",
      parts: [
        ["Futures", "A future is an agreement to buy or sell at a fixed price on a fixed date. You put down a deposit, often around a fifth of the value. If one lot is worth ₹6,00,000, a 2% fall costs you ₹12,000, and your broker can ask for more money the same day. You can lose more than your deposit."],
        ["Buying options", "You pay a price, the premium, for the right to buy (a call) or sell (a put) at a fixed price. The most you can lose is the premium, and losing all of it is common. An option loses value every day, so you must be right about the direction, the size of the move and the time."],
        ["Selling options", "You receive the premium and hope the option ends worthless. That happens often, so it feels like steady income. But when the market moves sharply against you, one day can take away many months of gains. For a sold call the loss has no limit."],
        ["Why most people lose", "- Too large: one lot is often too big for the money in the account.", "- Costs: frequent trades pay brokerage and taxes each time.", "- Time: cheap options close to expiry usually end worthless.", "- No exit plan: the loss was never decided in advance."],
        ["If you still want to start", "- Learn with shares first.", "- Work out your loss in rupees for one lot before you enter. If it is more than you can accept, don't trade it.", "- Never use borrowed money or money you need.", "- Write down every trade and why you took it."],
      ],
    },
    hi: {
      title: "फ्यूचर और ऑप्शन कैसे काम करते हैं और ज़्यादातर लोग क्यों हारते हैं", short: "फ्यूचर और ऑप्शन के जोखिम", description: "फ्यूचर और ऑप्शन आसान शब्दों में, हर एक में कितना नुकसान हो सकता है, और SEBI ने क्या पाया: 10 में से लगभग 9 लोगों को नुकसान हुआ।",
      intro: "फ्यूचर और ऑप्शन में आप कम पैसा जमा करके बड़ी कीमत का सौदा करते हैं। इससे फ़ायदा भी बड़ा होता है और नुकसान भी। बाज़ार नियामक SEBI ने शेयर फ्यूचर और ऑप्शन के आम ट्रेडरों का अध्ययन किया और पाया कि मार्च 2025 तक के साल में 10 में से लगभग 9 को नुकसान हुआ।",
      parts: [
        ["फ्यूचर", "फ्यूचर एक तय तारीख पर तय भाव से खरीदने या बेचने का समझौता है। आप कीमत का एक हिस्सा, अक्सर लगभग पाँचवाँ, जमा करते हैं। एक लॉट ₹6,00,000 का हो तो 2% की गिरावट में ₹12,000 का नुकसान होता है। नुकसान जमा रकम से ज़्यादा भी हो सकता है।"],
        ["ऑप्शन खरीदना", "आप एक कीमत, यानी प्रीमियम, देकर तय भाव पर खरीदने (कॉल) या बेचने (पुट) का हक लेते हैं। ज़्यादा से ज़्यादा नुकसान प्रीमियम का है, और पूरा प्रीमियम चला जाना आम बात है। ऑप्शन की कीमत हर दिन घटती है।"],
        ["ऑप्शन बेचना", "आपको प्रीमियम मिलता है और आप चाहते हैं कि ऑप्शन बेकार हो जाए। ऐसा अक्सर होता है, इसलिए यह पक्की कमाई लगती है। पर बाज़ार तेज़ी से उल्टा जाए तो एक दिन में कई महीनों की कमाई जा सकती है। बेचे हुए कॉल में नुकसान की कोई सीमा नहीं।"],
        ["ज़्यादातर लोग क्यों हारते हैं", "- सौदा बहुत बड़ा: एक लॉट अक्सर खाते के पैसे के हिसाब से बहुत बड़ा होता है।", "- खर्च: हर सौदे पर ब्रोकरेज और टैक्स लगता है।", "- समय: एक्सपायरी के पास के सस्ते ऑप्शन आम तौर पर बेकार हो जाते हैं।", "- निकलने की योजना नहीं: नुकसान पहले से तय नहीं किया।"],
        ["फिर भी शुरू करना हो", "- पहले शेयरों से सीखें।", "- सौदे से पहले एक लॉट का नुकसान रुपयों में निकालें। वह सहने लायक न हो तो सौदा न करें।", "- उधार का या ज़रूरत का पैसा कभी न लगाएँ।", "- हर सौदा और उसकी वजह लिखें।"],
      ],
    },
  },
];

const T = {
  en: { base: "/learn", hub: "Learn", home: "Learn about shares, in plain words", lead: "Short guides with examples in rupees. No jargon, and no promises.", desc: "Short guides to stop-loss, position size, charges, put-call ratio, max pain, open interest, RSI and more, with examples in rupees. Free.", next: "Try it on a real share", more: "More guides", tail: "This guide explains how something works. It is not advice to buy or sell.", title: "Learn the stock market in plain words · Tudumm" },
  hi: { base: "/hi/learn", hub: "सीखें", home: "शेयर बाज़ार, आसान हिन्दी में", lead: "रुपयों के उदाहरण के साथ छोटे लेख। कोई कठिन शब्द नहीं, कोई झूठा वादा नहीं।", desc: "स्टॉप-लॉस, कितने शेयर खरीदें, शुल्क, पुट-कॉल रेशियो, मैक्स पेन, ओपन इंटरेस्ट और RSI पर छोटे लेख, रुपयों के उदाहरण के साथ। मुफ़्त।", next: "असली शेयर पर आज़माएँ", more: "और लेख", tail: "यह लेख समझाने के लिए है। यह खरीदने या बेचने की सलाह नहीं है।", title: "शेयर बाज़ार हिन्दी में सीखें · Tudumm" },
} as const;
const other = (l: Lang): Lang => (l === "en" ? "hi" : "en");

export function guidesHub(lang: Lang, origin: string): string {
  const t = T[lang];
  return layout({
    lang, path: t.base, title: t.title, description: t.desc, crumbs: [{ name: t.hub, path: t.base }], alternate: { lang: other(lang), path: T[other(lang)].base },
    body: `<h1>${t.home}</h1><p class="lead">${t.lead}</p>${GUIDES.map((g) => `<h2><a href="${t.base}/${g.slug}">${esc(g[lang].title)}</a></h2><p>${esc(g[lang].description)}</p>`).join("")}`,
  }, origin);
}

function lines(x: string[]): string {
  let out = "";
  let list: string[] = [];
  const flush = () => {
    if (list.length) out += `<ul>${list.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
    list = [];
  };
  for (const l of x) {
    if (l.startsWith("- ")) list.push(l.slice(2));
    else flush(), (out += `<p>${esc(l)}</p>`);
  }
  flush();
  return out;
}

export function guidePage(lang: Lang, slug: string, origin: string): string | null {
  const g = GUIDES.find((x) => x.slug === slug);
  if (!g) return null;
  const t = T[lang];
  const x = g[lang];
  const path = `${t.base}/${slug}`;
  const go = g.go.map(([p, en, hi]): [string, string] => [lang === "hi" && p.startsWith("/learn/") ? `/hi${p}` : p, lang === "hi" ? hi : en]);
  return layout({
    lang, path, title: `${x.title} · Tudumm`, description: x.description, crumbs: [{ name: t.hub, path: t.base }, { name: x.short, path }], alternate: { lang: other(lang), path: `${T[other(lang)].base}/${slug}` }, modified: GUIDES_UPDATED,
    body: `<article><h1>${esc(x.title)}</h1><p class="lead">${esc(x.intro)}</p>${x.parts.map(([h, ...l]) => `<h2>${esc(h)}</h2>${lines(l)}`).join("")}</article>${cta(t.next, t.tail, go)}<h2>${t.more}</h2><ul class="ls">${GUIDES.filter((y) => y.slug !== slug).map((y) => `<li><a href="${t.base}/${y.slug}">${esc(y[lang].short)}</a></li>`).join("")}</ul>`,
    data: [{ "@type": "Article", headline: x.title, description: x.description, inLanguage: lang === "hi" ? "hi" : "en-IN", datePublished: GUIDES_UPDATED, dateModified: GUIDES_UPDATED, author: { "@type": "Organization", name: "Tudumm", url: origin }, publisher: { "@type": "Organization", name: "Tudumm", url: origin }, mainEntityOfPage: origin + path, image: `${origin}/og/home.png` }],
  }, origin);
}
export const guidePaths = (): string[] => ["/learn", "/hi/learn", ...GUIDES.flatMap((g) => [`/learn/${g.slug}`, `/hi/learn/${g.slug}`])];
