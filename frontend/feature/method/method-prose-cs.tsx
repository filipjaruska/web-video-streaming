import type { ReactNode } from "react";

import { Cite } from "@/feature/method/cite";

import type { MethodSection } from "./method-sections";

/**
 * The method page's running text in Czech, one block per section, in the terms of the thesis
 * (žebříček, příčka, encode grid, obal, obálka, bod zlomu). Kept in step with `method-prose-en.tsx`.
 */
export function methodProseCs({
  schedule,
}: {
  schedule: string;
}): Record<MethodSection, ReactNode> {
  return {
    overview: (
      <>
        <p>
          Každé nahrané video prochází stejným řetězcem. Je analyzováno, zakódováno do tří žebříčků,
          změřeno, zabaleno pro HLS a DASH a nakonec přehráno za řízených síťových podmínek. Řetězec
          zjišťuje, zda žebříček přizpůsobený jednomu videu překoná pevný žebříček z průmyslové
          praxe a zda to platí právě pro animaci. Přizpůsobit žebříček konkrétnímu titulu je u filmů
          a seriálů zavedený postup <Cite ids={["aaron2015"]} />. Animace je těžší případ. Má velké
          ploché plochy, ostré obrysy, kresby držené po několik snímků a plynulé barevné přechody,
          které snadno pruhují. Komprimuje se jinak než hraný obsah a při příliš nízkém datovém toku
          se jinak i kazí <Cite ids={["sykora2005", "dale2017"]} />.
        </p>
        <p>
          Po nahrání je zdroj přepsán do souboru MP4 s indexem na začátku. V tomto kroku se nic
          nepřekódovává, obraz i zvuk zůstávají bit po bitu stejné. Původní soubor tak lze přehrát
          progresivně jako neadaptivní referenci a všechny další kroky čtou tentýž soubor. Stopy
          titulků jsou před tímto krokem vyjmuty a servírovány jako samostatné soubory WebVTT.
        </p>
      </>
    ),
    content: (
      <>
        <p>
          Než se cokoli zakóduje, je zdroj popsán prostorovou a časovou informací podle ITU-T P.910{" "}
          <Cite ids={["itu-p910"]} />. SI měří energii hran uvnitř snímku a TI změnu oproti
          předchozímu snímku. Obě se počítají pro každý snímek a výsledky ukazují jejich průměr a
          rozptyl. Společně umisťují video do roviny, která se běžně používá k rozlišení snadného
          obsahu od náročného. Komprimovatelnost předpovídají jen hrubě{" "}
          <Cite ids={["robitza2021"]} />, proto zde video popisují a žebříček neřídí.
        </p>
        <p>
          Pro animaci jsou důležitá ještě dvě čísla. Podíl duplicitních snímků počítá snímky s TI
          pod 2, tedy snímky opakující předchozí, jako když je kresba držena po dva nebo tři snímky.
          Práh leží těsně nad šumem kódování, který držená kresba ve ztrátovém masteru stále nese.
          Skóre CAMBI zdroje zaznamenává pruhování, které je ve zdroji už před kódováním, takže
          pruhování přidané kompresí lze odlišit od pruhování masteru.
        </p>
      </>
    ),
    static: (
      <>
        <p>
          Každý odvozený žebříček je porovnáván se žebříčkem H.264 pro video 16:9 ze specifikace
          Apple pro tvorbu HLS <Cite ids={["apple-hls"]} />. Kde specifikace nabízí v jednom
          rozlišení dvě příčky, což nastává u 1080p, 720p a 432p, je vybrána vyšší, takže statický
          žebříček má v každém rozlišení jednu příčku. Apple tyto hodnoty označuje za výchozí body
          pro typický obsah, které je třeba ověřit na skutečném obsahu. Použity beze změny zastupují
          obecné doporučení z praxe, které musí obsahově adaptivní žebříček překonat.
        </p>
      </>
    ),
    grid: (
      <>
        <p>
          Odvozený žebříček je předpovězen ze zkušebních kódování samotného videa. Encode grid
          zakóduje celý zdroj v každém ze šesti rozlišení statického žebříčku kodérem x264 při
          nastaveních konstantní kvality CRF 20, 24, 28, 32, 36 a 40{" "}
          <Cite ids={["x264", "ffmpeg-h264"]} />. Každé zkušební kódování je ohodnoceno metrikami
          VMAF a CAMBI proti zdroji. Jeho skutečný datový tok je změřen ze zakódovaného videa stejně
          jako u hotových příček, takže předpovězené a doručené body jsou přímo srovnatelné.
        </p>
        <p>
          Těchto 36 vzorků dává každému rozlišení hrubou křivku kvality v závislosti na datovém
          toku. Až patnáct dalších vzorků pak křivky zpřesní tam, odkud se bude žebříček číst. Po
          každém vzorku se odvodí předběžný žebříček a další vzorek míří na jeho příčky, na body
          zlomu mezi rozlišeními, pod nejnižší CRF, pokud nejvyšší příčka stále leží na strmé části
          své křivky, a do mezer v kvalitě širších než 2,5 VMAF. Grid se zastaví na 51 vzorcích.
          Běží přes celé video, ne přes výňatek, protože u krátkého videa výňatek ušetří málo času a
          popíše video hůře <Cite ids={["aaron2015"]} />.
        </p>
      </>
    ),
    derivation: (
      <>
        <p>
          Žebříček je z gridu odečten metodou konvexního obalu známou z kódování pro jednotlivé
          tituly <Cite ids={["aaron2015", "ortega1998"]} />. Kvalitou, se kterou pracuje, je
          harmonický průměr VMAF přes všechny snímky. Každé rozlišení dostane vlastní horní konvexní
          obal na logaritmické ose datového toku. Body, které stojí víc bez vyšší kvality, vypadnou,
          a stejně tak body pod harmonickým VMAF 20, kde skóre mnoho neříká. Horní obálka všech
          obalů pak ukazuje, které rozlišení je při každém datovém toku nejlepší. Kde se nejlepší
          rozlišení mění, má obálka bod zlomu.
        </p>
        <p>
          Každá příčka je vybrána tam, kde má obal jejího rozlišení stejný sklon λ, měřený ve VMAF
          na zdvojnásobení datového toku. Jeden sklon pro všechny příčky dělá žebříček optimálním,
          protože žádná příčka pak neplatí za bod kvality víc než jiná <Cite ids={["ortega1998"]} />
          . λ začíná na 4 a mění se jen proto, aby kvalita nejvyšší příčky zůstala mezi 88 a 95. Pod
          88 by byla nejvyšší příčka slabá tam, kde je lepší dostupná. Nad 95 by se platilo za
          rozdíly, které divák už nevidí.
        </p>
        <p>
          Bod se správným sklonem může padnout mimo rozsah, ve kterém je jeho rozlišení nejlepší,
          proto je každá příčka umístěna do přípustného intervalu. Interval začíná u okna jejího
          rozlišení a u 100 kb/s a končí u bodu zlomu k nejbližšímu vyššímu rozlišení a nejméně
          1,5krát pod příčkou nad ní. Každý žebříček si ponechává 1080p. Pokud 1080p na obálce nikdy
          nevyhraje, nahradí nejvyšší příčku v nejnižším toku, ve kterém dosáhne její kvality, takže
          zachování zdrojového rozlišení stojí datový tok, ne kvalitu. Nejvyšší příčka se pak kupuje
          podle kvality, ne podle sklonu. Divák s rezervou v propustnosti za její bity navíc téměř
          nic neplatí, proto je posunuta po své křivce směrem k VMAF 94, nejvýše na 2,5násobek svého
          datového toku a nikdy za změřené vzorky. Když se dvě sousední příčky ocitnou víc než
          dvojnásobně daleko od sebe, přidá se do jejich geometrického středu rozlišení, které
          žebříček ještě nemá. Žádné rozlišení se neobjeví dvakrát. Každá příčka zaznamenává
          pravidlo, které ji umístilo.
        </p>
      </>
    ),
    animation: (
      <>
        <p>
          Statický a obsahově adaptivní žebříček používají výchozí nastavení x264. Třetí žebříček
          přidává <code className="font-mono text-sm">-tune animation</code>, které zesiluje
          deblocking, oslabuje psychovizuální optimalizaci a adaptivní kvantizaci a povoluje více
          snímků B a referenčních snímků. Tato nastavení jsou určena pro ploché plochy s ostrými
          hranami <Cite ids={["ffmpeg-h264"]} />. S nimi se změří druhý grid přes stejné hodnoty
          CRF.
        </p>
        <p>
          Žebříček je pak odvozen z obou gridů zároveň, takže každá příčka může vzít to nastavení,
          které jí slouží lépe. Kvalitou, podle které se vybírá, je harmonické VMAF minus polovina
          průměrného skóre CAMBI. Pruhování je artefakt, který animaci škodí nejvíc, a VMAF ho téměř
          nezaznamená <Cite ids={["sole2022", "tandon2021"]} />. Vstupuje jako penalizace, ne jako
          cíl, protože s datovým tokem neklesá plynule. Nejprve roste, jak se kvantizace zhrubuje, a
          zmizí, jakmile je barevný přechod úplně pryč. Nejvyšší příčka je navíc držena pod
          předpovězeným CAMBI 5, kam dokumentace metriky zhruba klade pruhování, které začíná lehce
          rušit <Cite ids={["cambi-docs"]} />. Obě nastavení kladou klíčové snímky na stejné snímky,
          takže žebříček, který je kombinuje, zůstává přepínatelný.
        </p>
      </>
    ),
    packaging: (
      <>
        <p>
          Každá příčka je zakódována jednou, bez zvuku, dvouprůchodovým VBR na svůj cílový datový
          tok. Špička smí dosáhnout 1,5násobku cíle a vyrovnávací paměť dekodéru je trojnásobkem
          cíle <Cite ids={["ghasempour2025", "ffmpeg-h264"]} />. Grid se měří při konstantní
          kvalitě, kdy kodér utratí víc za náročné scény. Rezerva umožní totéž i příčce, takže její
          doručená kvalita odpovídá předpovědi. Preset, filtry a klíčové snímky jsou stejné jako v
          gridu. Klíčový snímek je vynucen každých 6 s, což je zároveň délka segmentu obou formátů a
          cílová délka, kterou doporučuje Apple <Cite ids={["apple-hls"]} />. Zvuk je zakódován
          jednou do AAC s 128 kb/s a sdílí ho všechny žebříčky i oba formáty.
        </p>
        <p>
          Obě balení jsou vystřižena ze stejných zakódovaných příček bez překódování. HLS používá
          fragmentované segmenty MP4 se zvukem ve vlastní skupině a DASH šablonované segmenty se
          zvukem ve vlastní adaptační sadě. Šířka pásma, kterou každý manifest deklaruje, je
          naměřený špičkový tok segmentu příčky plus zvuk. V obou formátech je to stejné číslo,
          takže pravidla ABR porovnávají svůj odhad propustnosti s tím, co bylo skutečně zakódováno.
          Kontrola po balení ověří, že každé balení nese zakódovanou příčku bit po bitu, že všechny
          příčky i oba formáty stříhají segmenty ve stejných okamžicích a že klíčové snímky jsou
          napříč příčkami zarovnané.
        </p>
      </>
    ),
    quality: (
      <>
        <p>
          Kvalita se měří metrikou VMAF, plnoreferenčním skóre od 0 do 100, které kombinuje několik
          jednodušších měr do odhadu vnímané kvality <Cite ids={["li2016"]} />. Každá příčka je
          převzorkována na rozlišení zdroje a porovnána s ním snímek po snímku. Předtím se obojí
          srovná na jednu časovou osu. Animace bývá uložena s proměnnou snímkovou frekvencí a
          zakódovaná příčka má konstantní, takže bez tohoto kroku by se porovnávaly sousední snímky.
          Ve stejném průchodu běží dva modely. Jedním je standardní vmaf_v0.6.1. Druhým je jeho
          varianta NEG, která nepřičítá body za doostření ani kontrast, jež neobnovují detail ze
          zdroje.
        </p>
        <p>
          Žebříčky se odvozují a porovnávají podle harmonického průměru přes snímky, ne podle
          aritmetického. Harmonický průměr dává větší váhu nízkým skóre, takže video je posuzováno
          podle svých náročných pasáží a krátký pokles, kterého si divák všimne, není rozpuštěn v
          dlouhé snadné části. CAMBI se počítá ve stejném průchodu. Je to index pruhování, který
          nepotřebuje referenci, a 0 znamená žádné pruhování{" "}
          <Cite ids={["sole2022", "tandon2021"]} />.
        </p>
      </>
    ),
    comparisons: (
      <>
        <p>
          Každý odvozený žebříček je porovnán se statickým pomocí BD-rate a BD-VMAF{" "}
          <Cite ids={["bjontegaard2001"]} />. Zabalené příčky každého žebříčku tvoří křivku
          doručeného datového toku videa proti harmonickému VMAF. BD-rate je průměrný rozdíl
          datového toku při stejné kvalitě v rozsahu, který pokrývají obě křivky, a záporná hodnota
          je úspora. BD-VMAF je průměrný rozdíl kvality při stejném datovém toku. BD-rate se uvádí
          dvakrát, jednou přes celý společný rozsah a jednou od harmonického VMAF 60 výše, kde se
          divákům obsah skutečně doručuje. Křivky jsou interpolovány splajny Akima, nebo PCHIP tam,
          kde Akima v rozsahu není monotónní, a použitá metoda je uložena u každé hodnoty{" "}
          <Cite ids={["herglotz2022"]} />.
        </p>
        <p>
          Vliv nastavení pro animaci se měří zvlášť, na dvou gridech a ne na dvou žebříčcích,
          protože každý žebříček si volí vlastní datové toky. Párují se vzorky se stejným rozlišením
          a stejným CRF. Oba gridy kódují tentýž zdroj, takže dva vzorky jednoho páru se liší jen
          nastavením kodéru.
        </p>
      </>
    ),
    playback: (
      <>
        <p>
          Přehrávač přehrává HLS přes hls.js, DASH přes dash.js a zdroj přes element video
          prohlížeče. Obě knihovny jsou nastaveny stejně. Cílový zásobník je 30 s, nebo 8 s v
          proměnné síti popsané níže, a první odhad propustnosti je 2 Mb/s. Každý adaptivní běh
          začíná na stejné příčce, té nejvyšší, jejíž deklarovaný datový tok se vejde do 90 % tohoto
          odhadu, a zůstává na ní, dokud nedorazí první segment. Porovnávané žebříčky tak startují
          ze stejného bodu.
        </p>
        <p>
          Pravidla adaptace jsou v této aplikaci implementována jednou a zapojena do obou
          přehrávačů, kde nahrazují jejich vlastní pravidla. Pravidla hls.js a dash.js rozhodují
          jinak, i když nesou stejné jméno, a jejich porovnání by přičítalo protokolu rozdíl v
          algoritmu. Pravidlo buffer je BOLA-BASIC <Cite ids={["spiteri2020"]} />. Pod 4 s zásobníku
          přejdou všechna tři adaptivní pravidla na nejnižší příčku.
        </p>
        <p>
          Pravidla throughput a buffer zůstávají v publikované podobě a vidí jen manifest. Pravidlo
          hybrid je optimalizované a čte i to, co o žebříčku změřil řetězec zpracování. Pro každý
          segment každé příčky dostane přehrávač jeho velikost na disku. Deklarovaná šířka pásma je
          špičkový tok segmentu, který je výrazně nad tím, kolik váží většina segmentů, takže
          pravidlo, které ji porovnává s odhadem propustnosti, přeskakuje příčky, které by spojení
          uneslo. Pravidlo hybrid místo toho porovnává skutečnou velikost dalšího segmentu a začíná
          na příčce, jejíž průměrný datový tok se vejde.
        </p>
      </>
    ),
    networks: (
      <>
        <p>
          Síťové podmínky emuluje server. Každý požadavek měřeného běhu nese token běhu a jméno jeho
          profilu. Odpověď začne o jednu dobu obrátky později a posílá se po blocích 16 kB rychlostí
          profilu. Všechny požadavky jednoho běhu sdílejí tuto rychlost, takže segmenty videa a
          zvuku stahované současně si spojení dělí jako na skutečné síti. Nečinné spojení nesbírá
          kredit, který by později mohl vyrazit nad rychlost profilu. Server nemůže zahazovat
          segmenty TCP, proto je ztráta emulována svou cenou. Ztracený paket se posílá dvakrát a
          zdrží data za sebou o jednu dobu obrátky.
        </p>
        <p>
          Rychlosti jsou nastaveny vůči statickému žebříčku. 4G unese i jeho nejvyšší příčku se
          špičkami a zvukem. 3G leží pod všemi příčkami kromě tří nejnižších, takže každé adaptivní
          pravidlo musí adaptovat. Proměnný profil běží {schedule}, počítáno serverem od okamžiku
          startu běhu, takže změna zasáhne i segment, který se právě stahuje. Nezačíná bez omezení,
          protože na otevřeném spojení by přehrávač stáhl krátké video během první sekundy a
          pozdější změny by už neměly co ovlivnit. Ze stejného důvodu je jeho cílový zásobník 8 s a
          jeho výsledky se čtou jen relativně ke statickému žebříčku téhož videa.
        </p>
      </>
    ),
    runs: (
      <>
        <p>
          Úplné měření videa přehraje každou kombinaci tří žebříčků, dvou protokolů, čtyř pravidel a
          čtyř síťových profilů, tedy 32 buněk na žebříček, a k tomu progresivní zdroj v každém
          profilu. Každá buňka se přehraje třikrát, což dává 300 přehrání na video. Každý běh nese
          jedinečný token, takže nic není servírováno z mezipaměti prohlížeče, a přehrávač se pro
          každý běh připojí znovu. Běh, který se nespustí do 20 s, je zaznamenán jako neúspěšný, a
          běh končí po trojnásobku délky videa, nejdříve však po 60 s. Přehrávač DASH může hlásit
          video o něco delší, než je jeho poslední segment, a pak čekat na data, která neexistují.
          Běh, který takto čeká s celým videem přehraným nebo v zásobníku, končí tam, kde čekání
          začalo, a čekání se nepočítá jako zastavení.
        </p>
        <p>
          Přehrávač je vzorkován jednou za sekundu a relace je shrnuta z tohoto záznamu{" "}
          <Cite ids={["qin2019"]} />. Shrnutí obsahuje dobu do spuštění, počet a délku zastavení,
          podíl bufferování, tedy dobu zastavení vůči době od spuštění do konce, průměrný zásobník,
          přepnutí kvality a oscilace, časově vážený datový tok, podíl času na nejvyšší příčce a
          doručenou kvalitu. Doručená kvalita připíše každé přehrané sekundě harmonické VMAF
          segmentu, který byl na obrazovce, v příčce, ve které se přehrával. Průměr příčky přes celé
          video by zakryl, jak se kvalita po videu mění. Časově vážené hodnoty počítají čas média,
          takže zastavení nepřidá váhu příčce, na které obraz zamrzl. Doručená kvalita se uvádí i
          pro ustálený stav po prvním segmentu, protože každý adaptivní běh přehraje tento segment
          na stejné startovní příčce bez ohledu na žebříček.
        </p>
      </>
    ),
    browser: (
      <>
        <p>
          Mimo měřené běhy volí přehrávač způsob doručení podle toho, co prohlížeč podporuje. Také
          začíná na nejvyšší příčce, dokud nedorazí první segment, což měřené běhy nedělají.
        </p>
      </>
    ),
  };
}
