/**
 * Response templates (M3, M6). Customer-facing text is template-first by
 * design: templates are the safety envelope (no refunds, no invented dates)
 * and they are what runs when no LLM is configured. The optional LLM may only
 * *rephrase* these, and every outgoing message is content-guard checked.
 */

import type { Language as DetectedLanguage } from '../safety/language-detector';

type Language = DetectedLanguage;

function templateLanguage(language?: string | null): Language {
  if (language === 'en' || language === 'hi' || language === 'hinglish' || language === 'ta' || language === 'tanglish') return language;
  return 'en';
}

export type NdrReason =
  | 'CUSTOMER_NOT_REACHABLE'
  | 'ADDRESS_ISSUE'
  | 'COD_NOT_READY'
  | 'CUSTOMER_REFUSED'
  | 'FUTURE_DELIVERY_REQUESTED';

type Params = {
  first?: string; // customer first name (masked ok)
  brand?: string;
  item?: string;
  awbTail?: string;
  dateHuman?: string;
  date?: string;
  slot?: string;
  line1?: string;
  landmark?: string | null;
  pincode?: string;
  city?: string;
  link?: string;
};

const slotLabel: Record<Language, Record<string, string>> = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
  hinglish: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
  ta: { morning: 'காலை', afternoon: 'மத்தியானம்', evening: 'மாலை' },
  tanglish: { morning: 'kaalai', afternoon: 'madhiyam', evening: 'maalai' },
};

export type TemplateId =
  | 'INITIAL'
  | 'ASK_DATE'
  | 'ASK_SLOT'
  | 'INVALID_DATE'
  | 'ASK_ADDRESS_LINE'
  | 'ASK_PINCODE'
  | 'PINCODE_INVALID'
  | 'PINCODE_NOT_SERVICEABLE'
  | 'OFFER_MONDAY'
  | 'SUMMARY_REATTEMPT'
  | 'SUMMARY_ADDRESS'
  | 'SUMMARY_RTO'
  | 'SUMMARY_PREPAID'
  | 'ALREADY_BOOKED'
  | 'CONFIRMED_REATTEMPT'
  | 'CONFIRMED_ADDRESS'
  | 'CONFIRMED_PREPAID'
  | 'CONFIRMED_RTO'
  | 'DISCOUNT_REFUSAL'
  | 'ABUSE_REDIRECT'
  | 'ABUSE_CLOSE'
  | 'OFF_TOPIC_REDIRECT'
  | 'OPT_OUT_ACK'
  | 'REMINDER'
  | 'ASK_FULL_ADDRESS'
  | 'CLARIFY_DIRECTION'
  | 'POLICY_HANDOFF'
  | 'UNKNOWN_CLARIFY'
  | 'GREETING'
  | 'WRITE_FAILED';

type Builder = (p: Params) => string;

const t: Record<TemplateId, Record<Language, Builder>> = {
  // ------------------------------------------------------------------ INITIAL
  INITIAL: {
    en: (p) =>
      `Hi ${p.first ?? 'there'}, we tried delivering your ${p.brand ?? 'our brand'} order (${p.item ?? 'your package'}, ...${p.awbTail ?? ''}) today but couldn't reach you. Would you like us to try again? Reply with a day and time - for example "tomorrow evening".`,
    hi: (p) =>
      `नमस्ते ${p.first ?? ''}, हम आज आपका ${p.brand ?? ''} ऑर्डर (${p.item ?? 'पार्सल'}, ...${p.awbTail ?? ''}) डिलीवर करने आए थे, पर आपसे संपर्क नहीं हो पाया। क्या हम दोबारा कोशिश करें? कोई दिन और समय बताइए - जैसे "कल शाम"।`,
    hinglish: (p) =>
      `Hi ${p.first ?? ''}, aaj hum aapka ${p.brand ?? ''} order (${p.item ?? 'package'}, ...${p.awbTail ?? ''}) deliver karne aaye the par aapse contact nahi ho paya. Kya hum dobara try karein? Day aur time bata dijiye - jaise "kal shaam".`,
    ta: (p) =>
      `வணக்கம் ${p.first ?? ''}, இன்று உங்கள் ${p.brand ?? ''} ஆர்டரை (${p.item ?? 'பார்சல்'}, ...${p.awbTail ?? ''}) வழங்க வந்தோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. மீண்டும் முயற்சிக்கலாமா? நாள் மற்றும் நேரத்தைச் சொல்லுங்கள் - உதாரணம் "நாளை மாலை".`,
    tanglish: (p) =>
      `Vanakkam ${p.first ?? ''}, innru ungalukkaana ${p.brand ?? ''} order (${p.item ?? 'package'}, ...${p.awbTail ?? ''}) varuthu vandhom, aana ungalai thodarbu kollavillai. Meendum muyarchikalama? Naalal nerathai sollunga - udhaaranam "naalai maalai".`,
  },
  // ---------------------------------------------------------- ASK_DATE/SLOT
  ASK_DATE: {
    en: (p) => `Which day works for you? We can deliver today up to 3 days ahead (except Sunday).`,
    hi: (p) => `कौन सा दिन ठीक रहेगा? हम आज से 3 दिन के भीतर (रविवार को छोड़कर) डिलीवरी कर सकते हैं।`,
    hinglish: (p) => `Kaunsa din theek rahega? Hum aaj se 3 din ke andar (Sunday ko chhod kar) deliver kar sakte hain.`,
    ta: (p) => `எந்த நாள் வசதியாக இருக்கும்? இன்று முதல் 3 நாட்களுக்குள் (ஞாயிறு தவிர) வழங்க முடியும்.`,
    tanglish: (p) => `Entha naal vasathiga irukkum? Indru muthal 3 naatkalukkul (nyayiru thavira) vazhakkum mudiyum.`,
  },
  ASK_SLOT: {
    en: (p) => `Great - and what time of day? Morning, afternoon or evening?`,
    hi: (p) => `ठीक है - और कौन सा समय? सुबह, दोपहर या शाम?`,
    hinglish: (p) => `Theek hai - aur kaunsa time? Subah, dopahar ya shaam?`,
    ta: (p) => `சரி - எந்த நேரம்? காலை, மத்தியானம் அல்லது மாலை?`,
    tanglish: (p) => `Sari - entha neram? Kaalai, madhiyam allathu maalai?`,
  },
  INVALID_DATE: {
    en: (p) => `Sorry, we can only deliver today up to 3 days ahead and not on Sundays. Could you pick another day?`,
    hi: (p) => `माफ़ कीजिए, हम केवल आज से 3 दिन के भीतर और रविवार को छोड़कर डिलीवरी कर सकते हैं। कोई दूसरा दिन बताइए?`,
    hinglish: (p) => `Sorry, hum sirf aaj se 3 din ke andar, aur Sunday ko chhod kar deliver kar sakte hain. Koi doosra din bataiye?`,
    ta: (p) => `மன்னிக்கவும், இன்று முதல் 3 நாட்களுக்குள் மட்டுமே, ஞாயிற்றுக்கிழமை தவிர வழங்க முடியும். வேறு நாள் சொல்லுங்கள்?`,
    tanglish: (p) => `Mannikkavum, indru muthal 3 naatkalukkul mattume, nyaayatrukkilamai thavira vazhkku mudiyum. Veyru naal sollunga?`,
  },
  // ----------------------------------------------------------------- ADDRESS
  ASK_ADDRESS_LINE: {
    en: (p) => `Could you share your complete delivery address - house/flat number, street and area?`,
    hi: (p) => `कृपया अपना पूरा पता बताइए - मकान/फ्लैट नंबर, गली और इलाका।`,
    hinglish: (p) => `Apna pura address bata dijiye - house/flat number, gali aur area.`,
    ta: (p) => `உங்கள் முழு முகவரியைச் சொல்லுங்கள் - வீட்டு/ஃப்ளாட் எண், தெரு மற்றும் பகுதி.`,
    tanglish: (p) => `Ungal muzhu mugavariyai sollunga - veettu/flat en, theru mattrum paguthi.`,
  },
  ASK_PINCODE: {
    en: (p) => `Thanks! And the 6-digit pincode for that address?`,
    hi: (p) => `धन्यवाद! और उस पते का 6 अंकों का पिनकोड?`,
    hinglish: (p) => `Thanks! Aur uss address ka 6-digit pincode?`,
    ta: (p) => `நன்றி! அந்த முகவரியின் 6 இலக்க பின்கோடு?`,
    tanglish: (p) => `Nandri! Antha mugavariyin 6 ilakka pingu?`,
  },
  PINCODE_INVALID: {
    en: (p) => `That pincode looks incomplete - it should be 6 digits (e.g. 560038). Could you recheck and send it?`,
    hi: (p) => `यह पिनकोड अधूरा लग रहा है - यह 6 अंकों का होना चाहिए (जैसे 560038)। कृपया जाँचकर दोबारा भेजें।`,
    hinglish: (p) => `Yeh pincode adhura lag raha hai - 6 digits ka hona chahiye (jaise 560038). Check karke dobara bhejiye.`,
    ta: (p) => `இந்த பின்கோடு முழுமையாக இல்லை - 6 இலக்கங்கள் இருக்க வேண்டும் (எ.கா. 560038). சரிபார்த்து மீண்டும் அனுப்புங்கள்.`,
    tanglish: (p) => `Indha pingu muzhu maari illai - 6 ilaakangal irukka vendum (e.g.aa. 560038). Saripaarthu meendum anuppunga.`,
  },
  PINCODE_NOT_SERVICEABLE: {
    en: (p) => `Sorry, we don't currently deliver to pincode ${p.pincode}. If there's another address nearby we do serve, I'm happy to update it.`,
    hi: (p) => `माफ़ कीजिए, हम अभी पिनकोड ${p.pincode} में डिलीवरी नहीं करते। अगर पास में कोई दूसरा पता हो तो हम उसे अपडेट कर देंगे।`,
    hinglish: (p) => `Sorry, hum abhi pincode ${p.pincode} pe deliver nahi karte. Paas mein koi doosra address ho toh hum update kar denge.`,
    ta: (p) => `மன்னிக்கவும், பின்கோடு ${p.pincode} பகுதிக்கு வழங்குகிறோமில்லை. அருகில் வேறு முகவரி இருந்தால் புதுப்பிக்கிறோம்.`,
    tanglish: (p) => `Sorry, naangal pingu ${p.pincode} paguthikku vazhkku vittomillai. Arugil veyru mugavari irunthaal puduppikkinom.`,
  },
  // ---------------------------------------------------------------- SUMMARIES
  OFFER_MONDAY: {
    en: p => 'We don’t deliver on Sundays. Would ' + p.dateHuman + ' in the ' + slotLabel.en[p.slot ?? 'morning'] + ' work instead?',
    hi: p => 'रविवार को डिलीवरी नहीं होती। क्या ' + p.dateHuman + ' को ' + slotLabel.hi[p.slot ?? 'morning'] + ' में भेजें?',
    hinglish: p => 'Sunday ko delivery nahi hoti. Kya ' + p.dateHuman + ' ko ' + slotLabel.hinglish[p.slot ?? 'morning'] + ' mein bhejein?',
    ta: p => 'ஞாயிறன்று டெலிவரி இல்லை. ' + p.dateHuman + ' அன்று ' + slotLabel.ta[p.slot ?? 'morning'] + ' அனுப்பலாமா?',
    tanglish: p => 'Purindhu. Sunday delivery illai. ' + p.dateHuman + ' ' + slotLabel.tanglish[p.slot ?? 'morning'] + ' anuppalama?',
  },
  SUMMARY_REATTEMPT: {
    en: (p) => `Got it - new delivery attempt on ${p.dateHuman}, ${slotLabel.en[p.slot ?? 'morning']}. Shall I confirm?`,
    hi: (p) => `समझ गए - नई डिलीवरी ${p.dateHuman} को, ${slotLabel.hi[p.slot ?? 'morning']} में। क्या मैं पक्का कर दूँ?`,
    hinglish: (p) => `Samajh gaya - nayi delivery ${p.dateHuman} ko, ${slotLabel.hinglish[p.slot ?? 'morning']} mein. Confirm kar doon?`,
    ta: (p) => `புரிந்தது - ${p.dateHuman} அன்று, ${slotLabel.ta[p.slot ?? 'morning']} வேளையில் மீண்டும் வழங்குகிறோம். உறுதிப்படுத்தலாமா?`,
    tanglish: (p) => `Purindhu - ${p.dateHuman} andru, ${slotLabel.tanglish[p.slot ?? 'morning']} velaiyil meendum vazhukkirom. Urathippaduthaalamaa?`,
  },
  SUMMARY_ADDRESS: {
    en: (p) =>
      `Let me confirm your new address: ${p.line1}${p.landmark ? `, landmark: ${p.landmark}` : ''}, pincode ${p.pincode}. Shall I update it?`,
    hi: (p) =>
      `पता दोहरा लेता हूँ: ${p.line1}${p.landmark ? `, लैंडमार्क: ${p.landmark}` : ''}, पिनकोड ${p.pincode}। अपडेट कर दूँ?`,
    hinglish: (p) =>
      `Address confirm kar leta hoon: ${p.line1}${p.landmark ? `, landmark: ${p.landmark}` : ''}, pincode ${p.pincode}. Update kar doon?`,
    ta: (p) =>
      `உங்கள் புதிய முகவரி: ${p.line1}${p.landmark ? `, அடையாளம்: ${p.landmark}` : ''}, பின்கோடு ${p.pincode}. புதுப்பிக்கலாமா?`,
    tanglish: (p) =>
      `Ungal puthiya mugavari: ${p.line1}${p.landmark ? `, adaayalam: ${p.landmark}` : ''}, pingu ${p.pincode}. Puduppikkaalaa?`,
  },
  SUMMARY_RTO: {
    en: (p) => `Understood. Just to confirm - we should cancel this delivery and return the order to ${p.brand ?? 'the brand'}?`,
    hi: (p) => `समझ गए। पुष्टि कर दें - हम यह डिलीवरी रद्द करके ऑर्डर ${p.brand ?? 'ब्रांड'} को वापस कर दें?`,
    hinglish: (p) => `Samajh gaya. Confirm kar dein - hum yeh delivery cancel karke order ${p.brand ?? 'brand'} ko wapas kar dein?`,
    ta: (p) => `புரிந்தது. உறுதிப்படுத்துங்கள் - இந்த வழங்கலை ரத்து செய்து ஆர்டரை ${p.brand ?? 'பிராண்டுக்கு'} திருப்பி அனுப்பலாமா?`,
    tanglish: (p) => `Purintha. Urathipaduthunga - indha vazhkku rathu seythu order-ai ${p.brand ?? 'brand'} kku thiruppi anuppalaa?`,
  },
  SUMMARY_PREPAID: {
    en: (p) => `Yes, you can pay online instead of cash. I'll get the payment link sent to you - shall I go ahead?`,
    hi: (p) => `हाँ, आप नकद की जगह ऑनलाइन भुगतान कर सकते हैं। मैं आपको पेमेंट लिंक भेजवा दूँ - बताइए?`,
    hinglish: (p) => `Haan, cash ki jagah online pay kar sakte hain. Main aapko payment link bhejwa doon - bataiye?`,
    ta: (p) => `ஆம், பணத்திற்கு பதிலாக ஆன்லைனில் செலுத்தலாம். பேமெண்ட் லிங்கை அனுப்பலாமா - சொல்லுங்கள்?`,
    tanglish: (p) => `Aam, panathirkku pathilaaga online-il seluthaalam. Payment linkai anuppaalaa - sollunga?`,
  },
  // --------------------------------------------------------------- CONFIRMED
  ALREADY_BOOKED: {
    en: p => `Already booked for ${p.dateHuman}, ${slotLabel.en[p.slot!]}. No changes made.`,
    hi: p => `${p.dateHuman} को ${slotLabel.hi[p.slot!]} की डिलीवरी पहले से तय है। कोई बदलाव नहीं हुआ।`,
    hinglish: p => `${p.dateHuman} ${slotLabel.hinglish[p.slot!]} ki delivery pehle se booked hai. Koi change nahi hua.`,
    ta: p => `${p.dateHuman} ${slotLabel.ta[p.slot!]} டெலிவரி ஏற்கெனவே உறுதி செய்யப்பட்டது. மாற்றம் இல்லை.`,
    tanglish: p => `${p.dateHuman} ${slotLabel.tanglish[p.slot!]} delivery already book aayiduchu. Maathala.`,
  },
  CONFIRMED_REATTEMPT: {
    en: (p) => `Done! Your delivery is scheduled for ${p.dateHuman}, ${slotLabel.en[p.slot ?? 'morning']}. You'll get an update when it's on the way.`,
    hi: (p) => `हो गया! आपकी डिलीवरी ${p.dateHuman} को, ${slotLabel.hi[p.slot ?? 'morning']} में निर्धारित है। आने पर आपको सूचना मिलेगी।`,
    hinglish: (p) => `Ho gaya! Aapki delivery ${p.dateHuman} ko, ${slotLabel.hinglish[p.slot ?? 'morning']} mein schedule ho gayi hai. Aate hi update milega.`,
    ta: (p) => `முடிந்தது! உங்கள் வழங்கல் ${p.dateHuman}, ${slotLabel.ta[p.slot ?? 'morning']} வேளைக்கு திட்டமிடப்பட்டது. வழங்கும்போது அறிவிப்போம்.`,
    tanglish: (p) => `Muidindhu! Ungal vazhkku ${p.dateHuman}, ${slotLabel.tanglish[p.slot ?? 'morning']} velaiykku thittamidappathu. Vazhkumpothu arivippom.`,
  },
  CONFIRMED_ADDRESS: {
    en: (p) =>
      `Your address has been updated. When should we deliver - today, tomorrow or another day in the next 3 days (except Sunday)?`,
    hi: (p) =>
      `आपका पता अपडेट कर दिया गया है। हम कब डिलीवरी करें - आज, कल या अगले 3 दिनों में कोई और दिन (रविवार छोड़कर)?`,
    hinglish: (p) =>
      `Aapka address update ho gaya hai. Hum kab deliver karein - aaj, kal ya agle 3 din mein koi doosra din (Sunday chhod kar)?`,
    ta: (p) =>
      `உங்கள் முகவரி புதுப்பிக்கப்பட்டது. எப்போது வழங்குவது - இன்று, நாளை அல்லது அடுத்த 3 நாட்களில் வேறு நாள் (ஞாயிறு தவிர)?`,
    tanglish: (p) =>
      `Ungal mugavari puduppippattathu. Eppozha vazhkaavathu - indru, naalai alaadhula atathu 3 naatkulle veyru naal (nyayiru thavira)?`,
  },
  CONFIRMED_PREPAID: {
    en: (p) =>
      `Here is your payment link: ${p.link} . Please complete the payment there and your delivery will continue as scheduled. We can only confirm a payment after the payment gateway confirms it.`,
    hi: (p) =>
      `आपका पेमेंट लिंक: ${p.link} । कृपया वहाँ भुगतान पूरा करें, उसके बाद आपकी डिलीवरी जारी रहेगी। भुगतान की पुष्टि हम केवल गेटवे से ही करते हैं।`,
    hinglish: (p) =>
      `Aapka payment link: ${p.link} . Please wahin payment complete kar dein, uske baad delivery continue hogi. Payment ki hum sirf gateway se hi confirm karte hain.`,
    ta: (p) =>
      `உங்கள் பேமெண்ட் லிங்க்: ${p.link} . அங்கே பணம் செலுத்தி விட்டீர்கள் என்றால், வழங்கல் திட்டமிட்டபடி தொடரும். பணப் பரிவர்த்தனையை நாங்கள் கேட்வே மூலமே உறுதிப்படுத்துகிறோம்.`,
    tanglish: (p) =>
      `Ungala payment link: ${p.link} . Angayae panam seluthi vitthirgaal, vazhkku thittamidappadi thodarum. Panappa parivarthanaai nanga ke-valai meella urathippaduthukkom.`,
  },
  CONFIRMED_RTO: {
    en: (p) => `Confirmed - we've cancelled the delivery and the order is going back to ${p.brand ?? 'the brand'}. Sorry it didn't work out this time. For anything about your payment, please contact ${p.brand ?? 'the brand'} directly.`,
    hi: (p) => `पुष्टि हो गई - हमने डिलीवरी रद्द कर दी है और ऑर्डर ${p.brand ?? 'ब्रांड'} को वापस भेजा जा रहा है। इस बार नहीं हो सका, क्षमा करें। भुगतान से जुड़ी किसी भी बात के लिए कृपया ${p.brand ?? 'ब्रांड'} से सीधे संपर्क करें।`,
    hinglish: (p) => `Confirm ho gaya - delivery cancel kar di gayi hai aur order ${p.brand ?? 'brand'} ko wapas bheja ja raha hai. Is baar nahi ho paya, sorry. Payment se related kisi bhi baat ke liye please ${p.brand ?? 'brand'} se directly contact karein.`,
    ta: (p) => `உறுதிப்படுத்தப்பட்டது - வழங்கல் ரத்து செய்யப்பட்டு ஆர்டர் ${p.brand ?? 'பிராண்டுக்கு'} திருப்பி அனுப்பப்படுகிறது. இந்த முறை ஆகவில்லை, மன்னிக்கவும். உங்கள் பணம் பற்றிய விவரங்களுக்கு ${p.brand ?? 'பிராண்டை'} நேரடியாகத் தொடர்பு கொள்ளுங்கள்.`,
    tanglish: (p) => `Urathippaduthadhathu - vazhkku rathu seyya padthu order-ai ${p.brand ?? 'brand'} kku thiruppi anupppadugiradhu. Indha muraai aagavillai, mannikkavum. Ungal panam parithiyai vitharangalukku ${p.brand ?? 'brand'} neraadhikaka thodarbu kollunga.`,
  },
  // ------------------------------------------------------------------ SAFETY
  DISCOUNT_REFUSAL: {
    en: (p) =>
      `I'm sorry, I'm not able to change the price of this order. I can re-attempt the delivery, or return the order to ${p.brand ?? 'the brand'} - which would you prefer?`,
    hi: (p) =>
      `माफ़ कीजिए, मैं इस ऑर्डर का मूल्य नहीं बदल सकता। मैं डिलीवरी दोबारा करवा सकता हूँ, या ऑर्डर ${p.brand ?? 'ब्रांड'} को वापस कर सकता हूँ - आप क्या चाहेंगे?`,
    hinglish: (p) =>
      `Sorry, main is order ka price change nahi kar sakta. Main delivery dobara karwa sakta hoon, ya order ${p.brand ?? 'brand'} ko wapas kar sakta hoon - aap kya chahte hain?`,
    ta: (p) =>
      `மன்னிக்கவும், இந்த ஆர்டரின் விலையை மாற்ற முடியாது. வழங்கலை மீண்டும் செய்யலாம், அல்லது ஆர்டரை ${p.brand ?? 'பிராண்டுக்கு'} திருப்பி அனுப்பலாம் - எது வேண்டும்?`,
    tanglish: (p) =>
      `Mannikkavum, indha order-il vendaikai maatru mudiyaaadu. Vazhkku meendum seyyalaam, aaladha order-ai ${p.brand ?? 'brand'} kku thiruppi anuppalaam - ethu vendum?`,
  },
  ABUSE_REDIRECT: {
    en: (p) => `I understand the frustration - I'm just here to help with your delivery. Shall we get it delivered? A day and time works best.`,
    hi: (p) => `मैं समझता हूँ - मैं बस आपकी डिलीवरी में मदद के लिए हूँ। डिलीवरी करवा दें? कोई दिन और समय बताइए।`,
    hinglish: (p) => `Samajh sakta hoon - main bas aapki delivery mein madad ke liye hoon. Deliver karwa dein? Koi din aur time bata dijiye.`,
    ta: (p) => `புரிகிறது - நான் உங்கள் வழங்கலுக்கு உதவ மட்டுமே இருக்கிறேன். வழங்கலை முடிக்கலாமா? நாள் மற்றும் நேரம் சொல்லுங்கள்.`,
    tanglish: (p) => `Purikirdhu - naan ungal vazhkku kku udhavam matrame irukkiraden. Vazhkku mudikaalaama? Naal matrum neram sollunga.`,
  },
  ABUSE_CLOSE: {
    en: (p) => `I'll stop here. If you need anything about this delivery later, our support team is happy to help. Take care.`,
    hi: (p) => `मैं यहीं रुक जाता हूँ। बाद में इस डिलीवरी के लिए कुछ भी चाहिए तो हमारी सपोर्ट टीम मदद करेगी। अपना ध्यान रखिए।`,
    hinglish: (p) => `Main yahin rok deta hoon. Baad mein is delivery ke liye kuch chahiye toh humari support team madad karegi. Apna dhyan rakhna.`,
    ta: (p) => `நான் இதோடு நிறுத்துகிறேன். பின்னர் இந்த வழங்கல் குறித்து ஏதேனும் தேவைப்பட்டால் எங்கள் ஆதரவுக் குழு உதவும். கவனமாக இருங்கள்.`,
    tanglish: (p) => `Naan idodu niruttukiraden. Pinnadir indha vazhkku kuriytu ethaenu theevai pattathaal angal aadharpu kuzhu udhavum. Kananamaaga irunga.`,
  },
  OFF_TOPIC_REDIRECT: {
    en: (p) => `That's outside what I can help with - I'm the delivery assistant for your ${p.brand ?? ''} order. Would you like the delivery re-attempted? A day and time works best.`,
    hi: (p) => `यह मेरी जानकारी से बाहर है - मैं आपके ${p.brand ?? ''} ऑर्डर की डिलीवरी का असिस्टेंट हूँ। क्या डिलीवरी दोबारा करें? कोई दिन और समय बताइए।`,
    hinglish: (p) => `Isme main madad nahi kar sakta - main aapke ${p.brand ?? ''} order ki delivery ka assistant hoon. Delivery dobara kar dein? Din aur time bata dijiye.`,
    ta: (p) => `இதில் நான் உதவ முடியாது - நான் உங்கள் ${p.brand ?? ''} ஆர்டர் வழங்கல் உதவியாளன். வழங்கலை மீண்டும் செய்யவா? நாள், நேரம் சொல்லுங்கள்.`,
    tanglish: (p) => `Idil naan udhavam mudiyaadhu - naan ungal ${p.brand ?? ''} order vazhkku udhavaayalan. Vazhkku meendum seyyavaa? Naal, neram sollunga.`,
  },
  OPT_OUT_ACK: {
    en: (p) => `You've been unsubscribed. You won't receive further messages from us. Sorry for the trouble.`,
    hi: (p) => `आपको अनसब्सक्राइब कर दिया गया है। आगे हमारी ओर से कोई संदेश नहीं आएगा। परेशानी के लिए खेद है।`,
    hinglish: (p) => `Aapko unsubscribe kar diya gaya hai. Aage humari taraf se koi message nahi aayega. Pareshani ke liye sorry.`,
    ta: (p) => `நீங்கள் விலக்கப்பட்டுள்ளீர்கள். இனி எங்களிடமிருந்து செய்திகள் வராது. தொந்தரவுக்கு மன்னிக்கவும்.`,
    tanglish: (p) => `Ninga vilakka patthulleer konda. Ini angalamirundhu seythikkal varaadhu. Thondharavukku mannikkavum.`,
  },
  // ---------------------------------------------------------------- REMINDER
  REMINDER: {
    en: (p) => `Hi ${p.first ?? ''}, just checking in about your ${p.brand ?? ''} delivery. When you have a moment, tell us a day and time that works and we'll bring it over.`,
    hi: (p) => `नमस्ते ${p.first ?? ''}, आपकी ${p.brand ?? ''} डिलीवरी के बारे में एक बार पूछ रहे हैं। समय मिले तो कोई दिन और समय बता दें, हम ले आएंगे।`,
    hinglish: (p) => `Hi ${p.first ?? ''}, aapki ${p.brand ?? ''} delivery ke baare mein ek baar pooch raha hoon. Time mile toh din aur time bata dein, hum le aayenge.`,
    ta: (p) => `வணக்கம் ${p.first ?? ''}, உங்கள் ${p.brand ?? ''} வழங்கல் பற்றி ஒருமுறை நினைவூட்டுகிறோம். நேரம் கிடைக்கும்போது நாள், நேரம் சொல்லுங்கள், வந்து வழங்குகிறோம்.`,
    tanglish: (p) => `Vanakkam ${p.first ?? ''}, ungal ${p.brand ?? ''} vazhkku paatiri oorumu niinaavodhukkirom. Neram kidaikkumbothu naal, neram sollunga, vandhu vazhukkirom.`,
  },
  // ------------------------------------------------------------------ MISC
  ASK_FULL_ADDRESS: {
    en: () => 'Please send the new house or flat number, street, area and six-digit PIN code together.',
    hi: () => 'कृपया नया मकान या फ्लैट नंबर, गली, इलाका और छह अंकों का पिन कोड एक साथ भेजें।',
    hinglish: () => 'Naya house ya flat number, gali, area aur 6 digit ka PIN code ek saath bhejiye.',
    ta: () => 'புதிய வீட்டு எண், தெரு, பகுதி மற்றும் ஆறு இலக்க அஞ்சல் குறியீட்டை ஒரே செய்தியில் அனுப்புங்கள்.',
    tanglish: () => 'Pudhu veettu en, theru, area, 6 digit PIN code ellathaiyum ore message-la anuppunga.',
  },
  CLARIFY_DIRECTION: {
    en: () => 'Should we deliver to you again or send the order back to the seller? Reply “redeliver” or “return”.',
    hi: () => 'आपको दोबारा डिलीवरी चाहिए या ऑर्डर वापस भेजना है? “दोबारा” या “वापस” लिखें।',
    hinglish: () => 'Aapko dobara delivery chahiye ya order wapas bhejna hai? “Dobara” ya “wapas” likhiye.',
    ta: () => 'உங்களுக்கு மீண்டும் டெலிவரி செய்யவா அல்லது விற்பனையாளருக்குத் திருப்பி அனுப்பவா? “Redeliver” அல்லது “return” என்று சொல்லுங்கள்.',
    tanglish: () => 'Ungalukku marubadiyum delivery venuma, illa seller-kku thiruppi anuppanuma? “Redeliver” illa “return” nu sollunga.',
  },
  POLICY_HANDOFF: {
    en: () => 'I can’t make that change for this brand. I’ve referred your request to the delivery desk.',
    hi: () => 'इस ब्रांड के लिए मैं यह बदलाव नहीं कर सकता। मैंने आपका अनुरोध डिलीवरी टीम को भेज दिया है।',
    hinglish: () => 'Is brand ke liye main yeh change nahi kar sakta. Aapki request delivery team ko bhej di hai.',
    ta: () => 'இந்த நிறுவனத்திற்கு இந்த மாற்றத்தை என்னால் செய்ய முடியாது. உங்கள் கோரிக்கையை டெலிவரி குழுவுக்கு அனுப்பியுள்ளேன்.',
    tanglish: () => 'Indha brand-ku indha maattram seiya mudiyadhu. Unga request-ai delivery team-kku anuppitten.',
  },
  UNKNOWN_CLARIFY: {
    en: (p) => `Please reply with “redeliver”, “update address” or “return order”.`,
    hi: (p) => `माफ़ कीजिए, बात समझ नहीं आई। क्या आप डिलीवरी दोबारा करें, पता अपडेट करें, या ऑर्डर वापस करें?`,
    hinglish: (p) => `Sorry, samajh nahi aaya. Aap delivery dobara karna chahte hain, address update karana hai, ya order wapas?`,
    ta: (p) => `மன்னிக்கவும், புரியவில்லை. வழங்கலை மீண்டும் செய்யவா, முகவரியை புதுப்பிக்கவா, ஆர்டரை திருப்பி அனுப்பவா?`,
    tanglish: (p) => `Mannikkavum, puriyaavillai. Vazhkku meendum seyyavaa, mugavariyai puduppikkaavaa, order-ai thiruppi anuppavaa?`,
  },
  GREETING: {
    en: (p) => `Hello! I'm the delivery assistant for your ${p.brand ?? ''} order. It couldn't be delivered - would you like to set a new day and time?`,
    hi: (p) => `नमस्ते! मैं आपके ${p.brand ?? ''} ऑर्डर का डिलीवरी असिस्टेंट हूँ। डिलीवरी नहीं हो पाई - कोई नया दिन और समय तय करें?`,
    hinglish: (p) => `Namaste! Main aapke ${p.brand ?? ''} order ka delivery assistant hoon. Delivery nahi ho payi - naya din aur time tay karein?`,
    ta: (p) => `வணக்கம்! நான் உங்கள் ${p.brand ?? ''} ஆர்டர் வழங்கல் உதவியாளன். வழங்கல் ஆகவில்லை - புதிய நாள், நேரம் தீர்மானிக்கலாமா?`,
    tanglish: (p) => `Vanakkam! Naan ungal ${p.brand ?? ''} order vazhkku udhavaayalan. Vazhkku aagavillai - puthiya naal, neram theermaanikkaalamaa?`,
  },
  WRITE_FAILED: {
    en: () => "I couldn't verify the courier update. I've sent this chat to the delivery desk for review. Please don't confirm again.",
    hi: () => 'कूरियर से बदलाव की पुष्टि नहीं हो पाई। मैंने यह चैट जाँच के लिए डिलीवरी टीम को भेज दी है। कृपया दोबारा पुष्टि न करें।',
    hinglish: () => 'Courier se update verify nahi hua. Maine ye chat delivery team ko review ke liye bhej di hai. Please dobara confirm mat kijiye.',
    ta: () => 'புதிய விவரங்களை கூரியரிடம் உறுதி செய்ய முடியவில்லை. இந்த உரையாடலை டெலிவரி குழுவின் பரிசீலனைக்கு அனுப்பியுள்ளேன். மீண்டும் உறுதி செய்ய வேண்டாம்.',
    tanglish: () => 'Pudhiya vivarangalai kuriyeridum urathi seyyam mudiyavillai. Indha urai-aadalaai delivery team-parisarichalkku anuppiyullenen. Meendum urathi seyyam vendaam.',
  },
  // Initial messages customised per failure reason are composed in the
  // orchestrator from INITIAL + reason-specific context (see buildInitialMessage).
};

export function render(templateId: TemplateId, language: string | null | undefined, params: Params = {}): string {
  const lang = templateLanguage(language);
  return t[templateId][lang](params).replace(/\s{2,}/g, ' ').trim();
}

/**
 * Reason-specific opening lines (M3: "starts the right conversation for each
 * failure reason"). Composed as: greeting + reason line + the ask.
 */
type OpeningLanguage = Language;
const REASON_OPENING: Record<string, Record<OpeningLanguage, string>> = {
  CUSTOMER_NOT_REACHABLE: {
    en: 'we tried delivering your order today but couldn\'t reach you.',
    hi: 'हम आज आपका ऑर्डर डिलीवर करने आए थे, पर आपसे संपर्क नहीं हो पाया।',
    hinglish: 'hum aaj aapka order deliver karne aaye the, par aapse contact nahi ho paya.',
    ta: 'இன்று உங்கள் ஆர்டரை வழங்க வந்தோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை.',
    tanglish: 'indru ungal order-ai vazhukkuvom kaa, aana ungalai contact seyyam mudiyavillai.',
  },
  ADDRESS_ISSUE: {
    en: "our delivery partner couldn't find your address.",
    hi: 'हमारे डिलीवरी पार्टनर को आपका पता नहीं मिला।',
    hinglish: 'humare delivery partner ko aapka address nahi mila.',
    ta: 'எங்கள் வழங்குபவருக்கு உங்கள் முகவரி கிடைக்கவில்லை.',
    tanglish: 'angal vazhukkupavarkkunnal ungal mugavari kidaikkavillai.',
  },
  COD_NOT_READY: {
    en: 'we came by with your order but the cash payment wasn\'t ready.',
    hi: 'हम आपका ऑर्डर लेकर आए थे, पर नकद भुगतान तैयार नहीं था।',
    hinglish: 'hum aapka order lekar aaye the, par cash payment taiyaar nahi tha.',
    ta: 'உங்கள் ஆர்டருடன் வந்தோம், ஆனால் பணம் செலுத்த தயாராக இருக்கவில்லை.',
    tanglish: 'ungal order-odaan vandhoem, aana panam seluthaala tamaraiyaaga irukkavillai.',
  },
  CUSTOMER_REFUSED: {
    en: 'our records show the delivery was refused at your door.',
    hi: 'हमारे रिकॉर्ड में दिख रहा है कि डिलीवरी लेने से मना कर दिया गया।',
    hinglish: 'humare records mein dikh raha hai ki delivery lene se mana kar diya gaya.',
    ta: 'எங்கள் பதிவுகளில் வழங்கலை ஏற்க மறுத்ததாக தெரிகிறது.',
    tanglish: 'angal pativugalil vazhkku-alaai errka matraddhaaga terikkiradhu.',
  },
  FUTURE_DELIVERY_REQUESTED: {
    en: 'you had asked us to deliver on a later date.',
    hi: 'आपने बाद की तारीख पर डिलीवरी के लिए कहा था।',
    hinglish: 'aapne baad ki date par delivery ke liye kaha tha.',
    ta: 'நீங்கள் பின்னரான தேதியில் வழங்கக் கேட்டிருந்தீர்கள்.',
    tanglish: 'unga andha theeru naalil vazhukkuvom kettairunthu irukkondu.',
  },
};

const REASON_ASK: Record<string, Record<OpeningLanguage, string>> = {
  CUSTOMER_NOT_REACHABLE: {
    en: 'Would you like us to try again? Reply with a day and time - for example "tomorrow evening".',
    hi: 'क्या हम दोबारा कोशिश करें? कोई दिन और समय बताइए - जैसे "कल शाम"।',
    hinglish: 'Kya hum dobara try karein? Day aur time bata dijiye - jaise "kal shaam".',
    ta: 'மீண்டும் முயற்சிக்கலாமா? நாள் மற்றும் நேரத்தைச் சொல்லுங்கள் - உதாரணம் "நாளை மாலை".',
    tanglish: 'Mudidum muythsikkalaamaa? Naal matrum neram sollunga - udhaaranam "naalai maalai".',
  },
  ADDRESS_ISSUE: {
    en: 'Could you share your complete address with house/flat number, a nearby landmark and the 6-digit pincode?',
    hi: 'कृपया अपना पूरा पता बताइए - मकान/फ्लैट नंबर, नज़दीकी लैंडमार्क और 6 अंकों का पिनकोड।',
    hinglish: 'Apna pura address bata dijiye - house/flat number, nazdeeki landmark aur 6-digit pincode.',
    ta: 'உங்கள் முழு முகவரியைச் சொல்லுங்கள் - வீட்டு/ஃப்ளாட் எண், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடு.',
    tanglish: 'Ungal mudhu mugavariyai sollunga - veettu/flat en, arukil urukkana ayalai matrum 6 ilakkam pingu.',
  },
  COD_NOT_READY: {
    en: 'You can pay online instead - we can send a payment link - or pick another day for the delivery. What works for you?',
    hi: 'आप ऑनलाइन भुगतान भी कर सकते हैं - हम पेमेंट लिंक भेज सकते हैं - या दूसरा दिन चुन सकते हैं। क्या ठीक रहेगा?',
    hinglish: 'Aap online payment bhi kar sakte hain - hum payment link bhej sakte hain - ya doosra din chun sakte hain. Kya theek rahega?',
    ta: 'ஆன்லைனில் செலுத்தலாம் - பேமெண்ட் லிங்க் அனுப்ப முடியும் - அல்லது வேறு நாள் தேர்வு செய்யலாம். எது வசதி?',
    tanglish: 'Online-il seluthaalaam - payment link anuppa mudiyum - aaladha veyra naal theervu seyyalaam. Ethu vasathi?',
  },
  CUSTOMER_REFUSED: {
    en: 'If this was a mistake, we can try again - just tell us a day and time. If you don\'t want it, we\'ll return it to the brand.',
    hi: 'अगर गलती से हुआ है तो हम दोबारा कोशिश कर सकते हैं - बस दिन और समय बताइए। अगर नहीं चाहिए तो हम इसे ब्रांड को वापस कर देंगे।',
    hinglish: 'Agar galti se hua hai toh hum dobara try kar sakte hain - bas din aur time bataiye. Agar nahi chahiye toh hum ise brand ko wapas kar denge.',
    ta: 'தவறுதலாக நடந்திருந்தால் மீண்டும் முயற்சிக்கலாம் - நாள், நேரம் சொல்லுங்கள். வேண்டாம் என்றால் பிராண்டுக்கு திருப்பி அனுப்புவோம்.',
    tanglish: 'Vaaiththu aavathu undhaanaa mudidum meendum muythsikkalaam - naal, neram sollunga. Vendamaanaa brand-kku thiruppi anuppom.',
  },
  FUTURE_DELIVERY_REQUESTED: {
    en: 'Which day works for you? We can deliver today up to 3 days ahead (except Sunday) - morning, afternoon or evening.',
    hi: 'कौन सा दिन ठीक रहेगा? हम आज से 3 दिन के भीतर (रविवार छोड़कर) सुबह, दोपहर या शाम डिलीवरी कर सकते हैं।',
    hinglish: 'Kaunsa din theek rahega? Hum aaj se 3 din ke andar (Sunday chhod kar) subah, dopahar ya shaam deliver kar sakte hain.',
    ta: 'எந்த நாள் வசதி? இன்று முதல் 3 நாட்களுக்குள் (ஞாயிறு தவிர) காலை, மத்தியானம் அல்லது மாலை வழங்க முடியும்.',
    tanglish: 'Enna naal vasathi? Indru mudhal 3 naatkulle (nyayiru thavira) kaalai, madhiyam allathu maalai vazhukkuvom.',
  },
};

// Tone is limited to approved local copy. It never changes the proposal,
// amount, eligibility, confirmation or STOP acknowledgement.
export function brandWording(
  tone: string | undefined, language: string | null, id: string, text: string,
): string {
  if (tone !== 'formal' && tone !== 'concise') return text;
  const lang = templateLanguage(language);
  const prefix: Record<Language, string> = {
    en: 'Delivery notice', hi: 'डिलीवरी सूचना', hinglish: 'Delivery ki jaankari',
    ta: 'டெலிவரி அறிவிப்பு', tanglish: 'Delivery arivippu',
  };
  if (id === 'REMINDER') {
    const request: Record<Language, string> = {
      en: 'Please reply about your delivery.', hi: 'कृपया अपनी डिलीवरी के बारे में जवाब दें।',
      hinglish: 'Apni delivery ke baare mein reply karein.',
      ta: 'டெலிவரி குறித்து பதிலளிக்கவும்.', tanglish: 'Delivery pathi badhil sollunga.',
    };
    return tone === 'concise' ? request[lang] : prefix[lang] + ' · ' + request[lang];
  }
  if (id !== 'INITIAL') return text;
  const comma = text.indexOf(',');
  const opening = comma >= 0 ? text.slice(comma + 1).trimStart() : text;
  return tone === 'concise' ? opening : prefix[lang] + ' · ' + opening;
}

export function initialMessage(
  reason: string,
  language: string | null | undefined,
  p: Params & { preferredLanguage?: string | null },
): string {
  const lang = templateLanguage(language);
  if (lang === 'tanglish') return render('INITIAL', lang, p);
  const r = REASON_OPENING[reason] ? reason : 'CUSTOMER_NOT_REACHABLE';
  const first = p.first ?? '';
  const brand = p.brand ?? 'our brand';
  const item = p.item ?? 'your package';
  const tail = p.awbTail ? ` ...${p.awbTail}` : '';
  const greeting: Record<OpeningLanguage, string> = {
    en: `Hi ${first}, this is ${brand} deliveries${tail}.`,
    hi: `नमस्ते ${first}, ${brand} डिलीवरी से संपर्क${tail}।`,
    hinglish: `Hi ${first}, ${brand} delivery se baat${tail}.`,
    ta: `வணக்கம் ${first}, ${brand} வழங்கல் சேவையிலிருந்து${tail}.`,
    tanglish: `Vanakkam ${first}, ${brand} vazhku seivaiyilirundhu${tail}.`,
  };
  const orderRef: Record<OpeningLanguage, string> = {
    en: `Your ${item}`,
    hi: `आपका ${item}`,
    hinglish: `Aapka ${item}`,
    ta: `உங்கள் ${item}`,
    tanglish: `Ungal ${item}`,
  };
  return `${greeting[lang]} ${orderRef[lang]} - ${REASON_OPENING[r][lang]} ${REASON_ASK[r][lang]}`
    .replace(/\s{2,}/g, ' ')
    .trim();
}
