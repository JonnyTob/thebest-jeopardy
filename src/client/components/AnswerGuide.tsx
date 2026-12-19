export function AnswerGuide() {
  return <section className="answer-guide" lang="nb" aria-label="Slik svarer du på mobilen">
    <div className="answer-method">
      <div>
        <h2>Skriv svaret ditt</h2>
        <p>Skriv svaret i feltet på mobilen og trykk på <strong>Send svar</strong> før tiden går ut.</p>
        <p>Feil svar gir poengtrekk.</p>
      </div>
      <svg viewBox="0 0 404 85" role="img" aria-label="Svarfeltet på mobilen">
        <text x="4" y="17" fill="#d3e2dc" fontSize="14" fontWeight="600">Skriv svaret ditt</text>
        <rect x="4" y="29" width="389" height="46" rx="10" fill="#132425" stroke="#4a6964" />
      </svg>
    </div>
    <div className="answer-or">ELLER</div>
    <div className="answer-method">
      <div>
        <h2>Svar muntlig</h2>
        <p>Trykk på <strong>BUZZ</strong> når knappen er aktiv på mobilen. Er du først med rett svar vinner du ekstra poeng.</p>
        <p>Feil svar gir poengtrekk.</p>
      </div>
      <svg className="answer-buzzer" viewBox="0 0 344 361" role="img" aria-label="Den grønne BUZZ-knappen på mobilen">
        <defs>
          <radialGradient id="guide-buzzer-fill" cx="40%" cy="30%" r="75%">
            <stop stopColor="#1e514b" /><stop offset="100%" stopColor="#153f3a" />
          </radialGradient>
        </defs>
        <circle cx="170" cy="197" r="155" fill="#102f2c" />
        <circle cx="170" cy="183" r="165" fill="#68dcc1" fillOpacity=".13" />
        <circle cx="170" cy="183" r="151" fill="url(#guide-buzzer-fill)" stroke="#68dcc1" strokeWidth="8" />
        <g fill="white" textAnchor="middle">
          <text x="170" y="191" fontWeight="900" fontSize="50">BUZZ</text>
          <text x="170" y="226" fontSize="12">+400 riktig / −200 feil</text>
        </g>
      </svg>
    </div>
  </section>;
}