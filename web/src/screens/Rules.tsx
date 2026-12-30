import { DAYS_BEFORE_BIRTH, DAYS_FOR_SGI, DOUBLE_DAYS, DOUBLE_UNTIL_MONTHS, LAGSTA, LAST_KNOWN_YEAR, LEAST_SJUK, dailyRate, maxSgi, saveable, SJUK_FIRST } from "../plan/rules.ts";
import { formatNumber, Screen } from "../ui/widgets.tsx";

/** The rules that plans are checked against, and what isn't. */
export function Rules() {
  const years = [LAST_KNOWN_YEAR - 1, LAST_KNOWN_YEAR];
  return (
    <Screen title="Så räknar vi" back="/">
      <p class="lead">Reglerna kommer från Försäkringskassan och socialförsäkringsbalken, och stämdes av i december 2026. Planen är en hjälp på vägen. Det är Försäkringskassan som avgör.</p>
      <h2>Dagarna</h2>
      <ul class="prose">
        <li>Varje barn ger 480 dagar: 390 på sjukpenningnivå och 90 på lägstanivå. Tvillingar ger 660 och trillingar 840.</li>
        <li>90 dagar på sjukpenningnivå är reserverade för varje förälder. Resten räknar vi som att ni för över till varandra när det behövs. Det gör ni själva hos Försäkringskassan.</li>
        <li>De första {SJUK_FIRST} dagarna tas ut på sjukpenningnivå. Planen använder alltid de bäst betalda dagarna först.</li>
        <li>
          Ni kan ta ut dagar för samma barn samtidigt i högst {DOUBLE_DAYS} dagar, tills barnet är {DOUBLE_UNTIL_MONTHS} månader. De reserverade dagarna går inte att använda till det. För tvillingar gäller inte gränsen, eftersom ni kan ta ut dagar för varsitt barn.
        </li>
        <li>
          Från 4-årsdagen får ni ha högst {saveable(1)} dagar kvar, eller {saveable(2)} för tvillingar. De ska vara uttagna innan barnet fyller 12. Den som inte har slutat femte klass då har något längre på sig, vilket planen inte räknar med.
        </li>
        <li>
          Med ett nuläge räknar planen från det datumet, med de dagar ni har angett som uttagna. Dubbeldagar och dagar efter 4-årsdagen anges för sig, eftersom de har egna gränser. Månader med föräldralön anges också, och gäller före månaden med datumet. Det som är tidigare i planen ändrar inget av det.
        </li>
        <li>Dagar kan tas ut tidigast {DAYS_BEFORE_BIRTH} dagar före beräknad födsel.</li>
        <li>Föräldrapenning på en helg eller röd dag kräver föräldrapenning även arbetsdagen före eller efter. Vi antar att ni jobbar måndag till fredag.</li>
      </ul>
      <h2>Pengarna</h2>
      <table class="numbers">
        <thead>
          <tr>
            <td />
            {years.map((y) => (
              <th key={y}>{y}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>Högsta inkomst som räknas, per år</th>
            {years.map((y) => (
              <td key={y}>{formatNumber(maxSgi(y))} kr</td>
            ))}
          </tr>
          <tr>
            <th>Mest per dag på sjukpenningnivå</th>
            {years.map((y) => (
              <td key={y}>{formatNumber(dailyRate(1e6, y))} kr</td>
            ))}
          </tr>
          <tr>
            <th>Minst per dag på sjukpenningnivå</th>
            {years.map((y) => (
              <td key={y}>{LEAST_SJUK} kr</td>
            ))}
          </tr>
          <tr>
            <th>Per dag på lägstanivå</th>
            {years.map((y) => (
              <td key={y}>{LAGSTA} kr</td>
            ))}
          </tr>
        </tbody>
      </table>
      <ul class="prose">
        <li>Sjukpenningnivån är 80 % av 97 % av årslönen, delat med 365.</li>
        <li>Lönen minskar för varje vardag som man är hemma. På varje period kan ni välja om de andra vardagarna är jobb eller hemma utan ersättning. Annars räknas de som hemma fram till förskolestarten, och som jobb efter den. Enstaka dagar går att ändra i kalendern.</li>
        <li>Efter skatt räknas med Skatteverkets tabeller. Lön ger jobbskatteavdrag, men inte föräldrapenning. Försäkringskassan drar ofta 30 % varje månad, så pengarna kan komma i en annan takt, och resten jämnas ut i deklarationen.</li>
      </ul>
      <h2>Skydda SGI:n</h2>
      <p>
        SGI:n avgör ersättningen från Försäkringskassan, även vid sjukdom och vab. Den är skyddad under barnets första år. Efter det behöver den som inte jobbar ta ut minst {DAYS_FOR_SGI} dagar i veckan, eller jobba så mycket att det tillsammans blir som före ledigheten.
      </p>
      <h2>Det här räknar vi inte med</h2>
      <ul class="prose">
        <li>Delar av dagar, som halva eller fjärdedels dagar.</li>
        <li>Kravet på 240 dagars inkomst före födseln. Utan det är ersättningen {LEAST_SJUK} kr om dagen de första 180 dagarna.</li>
        <li>De 10 dagarna i samband med födseln, som inte tas från föräldradagarna.</li>
        <li>Ensam vårdnad, dagar till någon annan än föräldrarna, och barn som flyttar till Sverige.</li>
        <li>Lönehöjningar, och den som är student, egen företagare eller arbetslös.</li>
      </ul>
      <h2>Läs mer</h2>
      <ul class="prose">
        <li>
          <a href="https://www.forsakringskassan.se/privatperson/foralder/foraldrapenning" target="_blank" rel="noreferrer">
            Föräldrapenning hos Försäkringskassan
          </a>
        </li>
        <li>
          <a href="https://www.forsakringskassan.se/privatperson/sjukpenninggrundande-inkomst-sgi" target="_blank" rel="noreferrer">
            SGI hos Försäkringskassan
          </a>
        </li>
        <li>
          <a href="https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/socialforsakringsbalk-2010110_sfs-2010-110/" target="_blank" rel="noreferrer">
            Socialförsäkringsbalken, kapitel 12
          </a>
        </li>
      </ul>
    </Screen>
  );
}
