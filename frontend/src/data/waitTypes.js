// Svenska förklaringar till SQL Servers väntetyper (fliken Väntestatistik).
// Vilotider filtreras bort redan i src/monitor.js, getMdwWaitStatsHistory.

const WAIT_TYPES = {
  CXSYNC_PORT: {
    description: 'Trådarna i en parallell fråga väntar på att starta eller avsluta utbytet av rader med varandra. Finns från SQL Server 2022 och räknades tidigare in i CXPACKET.',
    recommendation: '• Bedöm tillsammans med CXPACKET.\n• Normalt i datalager med stora frågor.\n• Optimera de tyngsta frågorna innan inställningarna ändras.',
    color: '#FF6384'
  },
  BPSORT: {
    description: 'Trådar i en stor sortering i batchläge väntar på varandra. Vanligt vid columnstore-index och datalagerfrågor.',
    recommendation: '• Normalt vid stora laddningar och rapporter.\n• Tar en fråga för lång tid: kontrollera om sorteringen behövs och om statistiken är aktuell.',
    color: '#B565A7'
  },
  HTDELETE: {
    description: 'Trådar i batchläge väntar på varandra när en hashtabell ska tas bort, efter en stor sammanslagning eller gruppering.',
    recommendation: '• Normalt i datalager.\n• Höga värden kan bero på att arbetet är ojämnt fördelat mellan trådarna: uppdatera statistiken.',
    color: '#B565A7'
  },
  WRITE_COMPLETION: {
    description: 'Väntar på att en diskskrivning ska bli klar, till exempel när en databasfil växer, vid DBCC CHECKDB eller när sidor skrivs direkt till disk.',
    recommendation: '• Kontrollera diskarnas skrivtider.\n• Väx filer i förväg med rimliga steg.',
    color: '#4BC0C0'
  },
  PREEMPTIVE_OS_WRITEFILE: {
    description: 'SQL Server väntar på att Windows ska skriva till en fil, till exempel en säkerhetskopia, en spårningsfil eller en databasfil.',
    recommendation: '• Jämför med tiderna för säkerhetskopieringar.\n• Kontrollera skrivtiden på disken som filerna ligger på.',
    color: '#8D99AE'
  },
  CXPACKET: {
    description: 'Parallella frågor väntar på att synkronisera. Vanligt, men höga värden kan indikera suboptimal parallelism.',
    recommendation: '• Överväg att justera MAXDOP (max degree of parallelism).\n• Kontrollera om "Cost Threshold for Parallelism" behöver höjas.\n• Analysera om specifika frågor kan optimeras för att undvika onödig parallellism.',
    color: '#FF6384'
  },
  PAGEIOLATCH_SH: {
    description: 'Väntar på att läsa en datasida från disk till minnet (shared latch). Indikerar ofta I/O-flaskhalsar eller minnesbrist.',
    recommendation: '• Kontrollera disk I/O-prestanda.\n• Överväg att öka serverns minne (buffer pool) för att cacha mer data.\n• Analysera om saknade index orsakar stora tabellskanningar.',
    color: '#36A2EB'
  },
  PAGEIOLATCH_EX: {
    description: 'Väntar på att läsa en datasida från disk till minnet (exclusive latch), ofta relaterat till sid-splittar eller allokering.',
    recommendation: '• Kontrollera disk I/O-prestanda (särskilt skrivhastighet).\n• Analysera om TempDB behöver optimeras (flera filer).\n• Se över index och fill-factor för att minska sid-splittar.',
    color: '#FFCE56'
  },
  WRITELOG: {
    description: 'Väntar på att transaktionsloggen ska skrivas till disk. Indikerar en flaskhals i I/O-subsystemet för loggfilen.',
    recommendation: '• Kontrollera transaktionslogg-diskens prestanda.\n• Placera loggfilen på de snabbaste tillgängliga diskarna (SSD).\n• Analysera om transaktioner kan göras mindre eller mer effektiva (batching).',
    color: '#4BC0C0'
  },
  LCK_M_U: {
    description: 'Väntar på ett uppdateringslås (Update lock). Indikerar låskonflikter där en process väntar på att en annan ska släppa ett lås.',
    recommendation: '• Analysera långa transaktioner som håller lås.\n• Överväg att använda Read Committed Snapshot Isolation (RCSI).\n• Optimera frågor för att minska låstid och undvika eskalering.',
    color: '#9966FF'
  },
  ASYNC_NETWORK_IO: {
    description: 'Servern väntar på att klientapplikationen ska bearbeta och hämta resultat. Ofta ett problem i klienten, inte servern ("slow client").',
    recommendation: '• Kontrollera nätverksprestanda mellan server och klient.\n• Analysera om klientapplikationen hämtar data rad-för-rad (RBAR) istället för i bulk.\n• Begränsa mängden data som skickas om möjligt.',
    color: '#FF9F40'
  },
  OLEDB: {
    description: 'Väntar på svar via OLE DB, oftast från en länkad server. Används även internt av DBCC CHECKDB och av vissa övervakningsfrågor.',
    recommendation: '• Se vilka jobb och frågor som använder länkade servrar (fyrdelade namn eller OPENQUERY).\n• Hämta bara de rader som behövs, helst med OPENQUERY så att filtreringen görs på den andra servern.\n• Långa väntetider under nattliga laddningar är ofta väntade.',
    color: '#FF6384'
  },
  MSQL_DQ: {
    description: 'Väntar på att en distribuerad fråga mot en länkad server ska bli klar. Tiden motsvarar hur länge den andra servern arbetar.',
    recommendation: '• Undersök frågan på den länkade servern, det är där tiden går.\n• Kontrollera att filter skickas med till den andra servern (OPENQUERY).\n• Ofta väntat vid laddningar från andra system.',
    color: '#FF9F40'
  },
  PREEMPTIVE_COM_QUERYINTERFACE: {
    description: 'SQL Server väntar på ett anrop till en extern komponent (COM), ofta drivrutinen för en länkad server.',
    recommendation: '• Hänger ofta ihop med OLEDB och MSQL_DQ: börja med de länkade servrarna.\n• Agera om frågor hänger sig eller om tiden plötsligt ökar.',
    color: '#C9A227'
  },
  PREEMPTIVE_OS_DEVICEOPS: {
    description: 'SQL Server väntar på ett enhetsanrop i Windows, till exempel mot disk eller säkerhetskopieringsenhet.',
    recommendation: '• Jämför med tiderna för säkerhetskopieringar och diskkontroller.\n• Låga värden är normala.',
    color: '#8D99AE'
  },
  PREEMPTIVE_OS_REVERTTOSELF: {
    description: 'SQL Server byter tillbaka till sitt eget konto efter ett anrop som gjorts med en användares behörighet.',
    recommendation: 'Låga värden är normala. Ökar tiden kraftigt, undersök kontakten med domänkontrollanten.',
    color: '#8D99AE'
  },
  PREEMPTIVE_OS_SECURITYOPS: {
    description: 'SQL Server väntar på en behörighetskontroll i Windows eller Active Directory.',
    recommendation: 'Låga värden är normala. Ökar tiden kraftigt, undersök kontakten med domänkontrollanten.',
    color: '#8D99AE'
  },
  IO_COMPLETION: {
    description: 'Väntar på diskläsning eller diskskrivning som inte gäller vanliga datasidor, till exempel sorteringar i tempdb eller återläsning.',
    recommendation: '• Kontrollera diskarnas svarstider, särskilt för tempdb.\n• Leta efter stora sorteringar som inte får plats i minnet.',
    color: '#36A2EB'
  },
  BACKUPIO: {
    description: 'En säkerhetskopiering väntar på att läsa eller skriva data.',
    recommendation: '• Normalt medan säkerhetskopior tas.\n• Tar kopieringen för lång tid, kontrollera målets disk eller nätverk.',
    color: '#6C8EBF'
  },
  BACKUPBUFFER: {
    description: 'En säkerhetskopiering väntar på en ledig buffert.',
    recommendation: '• Normalt medan säkerhetskopior tas.\n• Tar kopieringen för lång tid, kontrollera målets disk eller nätverk.',
    color: '#6C8EBF'
  },
  ASYNC_IO_COMPLETION: {
    description: 'Väntar på längre diskarbete i bakgrunden, ofta säkerhetskopiering eller att en databasfil växer.',
    recommendation: '• Normalt under säkerhetskopiering.\n• Väx filer i förväg med rimliga steg.',
    color: '#6C8EBF'
  },
  SOS_SCHEDULER_YIELD: {
    description: 'En fråga har använt sin tilldelade CPU-tid och väntar på sin tur igen.',
    recommendation: '• Låga värden är normala.\n• Vid hög CPU: se fliken Topp CPU Frågor och leta efter saknade index.',
    color: '#E76F51'
  },
  THREADPOOL: {
    description: 'Det finns inga lediga arbetstrådar. Nya frågor och inloggningar får vänta.',
    recommendation: '⚠️ Allvarligt om det syns regelbundet.\n• Leta efter blockeringskedjor och många samtidiga parallella frågor.',
    color: '#D62828'
  },
  RESOURCE_SEMAPHORE: {
    description: 'En fråga väntar på arbetsminne för sortering eller hashning innan den kan starta.',
    recommendation: '• Leta efter frågor med stora minnestilldelningar.\n• Uppdatera statistiken och se över index.',
    color: '#D62828'
  },
  XTP_PREEMPTIVE_TASK: {
    description: 'Bakgrundstråd för minnesoptimerade tabeller (In-Memory OLTP).',
    recommendation: '✅ Normalt och ofarligt. Ingen åtgärd krävs.',
    color: '#27ae60'
  },
  CXCONSUMER: {
    description: 'Den mottagande sidan i en parallell fråga väntar på rader. Problem med parallellitet syns i stället som CXPACKET.',
    recommendation: '✅ Normalt och ofarligt. Ingen åtgärd krävs.',
    color: '#27ae60'
  },
  MEMORY_ALLOCATION_EXT: {
    description: 'SQL Server allokerar minne. Räknas i mycket korta steg.',
    recommendation: '✅ Normalt och ofarligt. Ingen åtgärd krävs.',
    color: '#27ae60'
  }
};

// Används när väntetypen inte har en egen förklaring. Första träffen gäller.
const WAIT_FAMILIES = [
  {
    pattern: /^QDS_/,
    description: 'Bakgrundsarbete i Query Store, som sparar statistik om frågor. Tråden sover när den inte har något att göra, och sömnen räknas som väntetid.',
    recommendation: '✅ Normalt och ofarligt. Ingen åtgärd krävs.',
    color: '#27ae60'
  },
  {
    pattern: /^(SLEEP_|BROKER_|XE_|SQLTRACE_|PVS_|PARALLEL_REDO_)/,
    description: 'En bakgrundstråd i SQL Server som vilar mellan sina arbetspass.',
    recommendation: '✅ Normalt och ofarligt. Ingen åtgärd krävs.',
    color: '#27ae60'
  },
  {
    pattern: /^LCK_M_/,
    description: 'En fråga väntar på ett lås som en annan fråga håller, så kallad blockering.',
    recommendation: '• Se vem som blockerar i Aktivitetsmonitorn.\n• Korta ner långa transaktioner.\n• Överväg Read Committed Snapshot Isolation (RCSI) om läsare blockeras av skrivare.',
    color: '#9966FF'
  },
  {
    pattern: /^PAGEIOLATCH_/,
    description: 'Väntar på att en datasida ska läsas från disk till minnet.',
    recommendation: '• Kontrollera diskarnas svarstider.\n• Leta efter saknade index som orsakar stora genomsökningar.',
    color: '#36A2EB'
  },
  {
    pattern: /^PAGELATCH_/,
    description: 'Flera frågor vill använda samma sida i minnet samtidigt. Det gäller inte disken.',
    recommendation: '• Vanligt i tempdb: kontrollera att det finns flera lika stora datafiler.\n• Kan även bero på många samtidiga insättningar sist i en tabell.',
    color: '#F4A261'
  },
  {
    pattern: /^LATCH_/,
    description: 'Väntar på en intern struktur i SQL Server, ofta vid parallella genomsökningar.',
    recommendation: '• Jämför med CXPACKET.\n• Undersök stora parallella frågor.',
    color: '#F4A261'
  },
  {
    pattern: /^CX/,
    description: 'Trådarna i en parallell fråga väntar på varandra.',
    recommendation: '• Se över MAXDOP och Cost Threshold for Parallelism.\n• Optimera de tyngsta frågorna.',
    color: '#FF6384'
  },
  {
    pattern: /^HADR_/,
    description: 'Hör till Always On-tillgänglighetsgrupper: synkronisering eller bakgrundsarbete.',
    recommendation: '• HADR_SYNC_COMMIT: kontrollera nätverk och loggdisk på repliken.\n• Övriga är oftast normala.',
    color: '#2A9D8F'
  },
  {
    pattern: /^PREEMPTIVE_/,
    description: 'SQL Server väntar på ett anrop utanför sig själv, till exempel till Windows, Active Directory eller en drivrutin.',
    recommendation: 'Låga värden är normala. Ökar tiden kraftigt, undersök den externa resursen.',
    color: '#8D99AE'
  },
  {
    pattern: /^BACKUP/,
    description: 'Hör till säkerhetskopiering.',
    recommendation: 'Normalt medan säkerhetskopior tas.',
    color: '#6C8EBF'
  }
];

const UNKNOWN = {
  description: 'Det finns ingen svensk förklaring för den här väntetypen ännu.',
  recommendation: 'Läs mer via länkarna nedan. Jämför också med tidigare dagar: en plötslig ökning är viktigare än värdet i sig.',
  color: '#95a5a6'
};

export function getWaitStatInfo(waitType) {
  const name = String(waitType || '');
  const info = (Object.hasOwn(WAIT_TYPES, name) && WAIT_TYPES[name])
    || WAIT_FAMILIES.find(f => f.pattern.test(name))
    || UNKNOWN;
  return {
    description: info.description,
    recommendation: info.recommendation,
    color: info.color,
    links: [
      { text: `SQLSkills – ${name} (engelska)`, url: `https://www.sqlskills.com/help/waits/${encodeURIComponent(name.toLowerCase())}/` },
      { text: 'Microsoft – alla väntetyper', url: 'https://learn.microsoft.com/sv-se/sql/relational-databases/system-dynamic-management-views/sys-dm-os-wait-stats-transact-sql' }
    ]
  };
}
