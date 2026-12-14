// i18n de "Agenda Detalle":
//  1. Sidebar.agendaDetalle + Settings.rolesConfig.navKeys.agendaDetalle
//  2. Namespace completo "AgendaDetalle"
import { readFileSync, writeFileSync } from "node:fs";

const NAV = {
  es: { agendaDetalle: "Agenda Detalle", tarifarios: "Tarifarios" },
  en: { agendaDetalle: "Agenda Detail", tarifarios: "Rate tables" },
  pt: { agendaDetalle: "Agenda Detalhes", tarifarios: "Tarifários" },
  ko: { agendaDetalle: "일정 상세", tarifarios: "요율표" },
};

const NS = {
  es: {
    title: "Agenda Detalle",
    subtitle: "Análisis financiero de los servicios: valores por especialista, por servicio y detalle de cada cita",
    loadFailed: "No se pudo cargar el análisis",
    networkError: "Error de conexión",
    filterSpecialist: "Especialista",
    filterAll: "Todas",
    filterFrom: "Desde",
    filterTo: "Hasta",
    quickCurrentMonth: "Mes actual",
    quickPrevMonth: "Mes anterior",
    quickClear: "Limpiar fechas",
    statGeneral: "Total general",
    statServices: "Servicios",
    statSpecialists: "Especialistas",
    statClients: "Clientes",
    bySpecialistTitle: "Total por especialista",
    byServiceTitle: "Total por servicio",
    detailTitle: "Detalle de servicios",
    colSpecialist: "Especialista",
    colClient: "Cliente",
    colService: "Servicio",
    colDate: "Fecha",
    colValue: "Valor",
    colCount: "Citas",
    colTotal: "Total",
    empty: "Sin servicios en este rango",
    prev: "Anterior",
    next: "Siguiente",
    pageOf: "Página {page} de {pages}",
    perPage: "Por página",
    all: "Todos",
  },
  en: {
    title: "Agenda Detail",
    subtitle: "Financial analysis of services: values per specialist, per service and detail of each appointment",
    loadFailed: "Could not load the analysis",
    networkError: "Connection error",
    filterSpecialist: "Specialist",
    filterAll: "All",
    filterFrom: "From",
    filterTo: "To",
    quickCurrentMonth: "Current month",
    quickPrevMonth: "Previous month",
    quickClear: "Clear dates",
    statGeneral: "General total",
    statServices: "Services",
    statSpecialists: "Specialists",
    statClients: "Clients",
    bySpecialistTitle: "Total per specialist",
    byServiceTitle: "Total per service",
    detailTitle: "Service detail",
    colSpecialist: "Specialist",
    colClient: "Client",
    colService: "Service",
    colDate: "Date",
    colValue: "Value",
    colCount: "Appointments",
    colTotal: "Total",
    empty: "No services in this range",
    prev: "Previous",
    next: "Next",
    pageOf: "Page {page} of {pages}",
    perPage: "Per page",
    all: "All",
  },
  pt: {
    title: "Agenda Detalhes",
    subtitle: "Análise financeira dos serviços: valores por especialista, por serviço e detalhe de cada atendimento",
    loadFailed: "Não foi possível carregar a análise",
    networkError: "Erro de conexão",
    filterSpecialist: "Especialista",
    filterAll: "Todas",
    filterFrom: "De",
    filterTo: "Até",
    quickCurrentMonth: "Mês atual",
    quickPrevMonth: "Mês anterior",
    quickClear: "Limpar datas",
    statGeneral: "Total geral",
    statServices: "Atendimentos",
    statSpecialists: "Especialistas",
    statClients: "Clientes",
    bySpecialistTitle: "Total por especialista",
    byServiceTitle: "Total por serviço",
    detailTitle: "Detalhe de serviços",
    colSpecialist: "Especialista",
    colClient: "Cliente",
    colService: "Serviço",
    colDate: "Data",
    colValue: "Valor",
    colCount: "Atendimentos",
    colTotal: "Total",
    empty: "Sem serviços neste intervalo",
    prev: "Anterior",
    next: "Próxima",
    pageOf: "Página {page} de {pages}",
    perPage: "Por página",
    all: "Todos",
  },
  ko: {
    title: "일정 상세",
    subtitle: "서비스 재무 분석: 전문가별·서비스별 금액과 각 예약의 상세",
    loadFailed: "분석을 불러올 수 없습니다",
    networkError: "연결 오류",
    filterSpecialist: "전문가",
    filterAll: "전체",
    filterFrom: "부터",
    filterTo: "까지",
    quickCurrentMonth: "이번 달",
    quickPrevMonth: "지난달",
    quickClear: "날짜 지우기",
    statGeneral: "전체 합계",
    statServices: "서비스",
    statSpecialists: "전문가",
    statClients: "고객",
    bySpecialistTitle: "전문가별 합계",
    byServiceTitle: "서비스별 합계",
    detailTitle: "서비스 상세",
    colSpecialist: "전문가",
    colClient: "고객",
    colService: "서비스",
    colDate: "날짜",
    colValue: "금액",
    colCount: "예약",
    colTotal: "합계",
    empty: "해당 기간에 서비스가 없습니다",
    prev: "이전",
    next: "다음",
    pageOf: "{page} / {pages} 페이지",
    perPage: "페이지당",
    all: "전체",
  },
};

for (const [lang, nav] of Object.entries(NAV)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Sidebar?.agendaDetalle !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  const ns = NS[lang];
  let src = readFileSync(path, "utf8");

  // 1. Sidebar + rolesConfig.navKeys: tras tarifarios (menú 4sp /
  //    navKeys 8sp — posiciones únicas por valor).
  const menuAnchor = `\n    "tarifarios": ${JSON.stringify(nav.tarifarios)}`;
  if (src.split(menuAnchor).length - 1 !== 1) throw new Error(`${lang}: ancla menú x${src.split(menuAnchor).length - 1}`);
  src = src.replace(menuAnchor, `${menuAnchor},\n    "agendaDetalle": ${JSON.stringify(nav.agendaDetalle)}`);
  const navAnchor = `\n        "tarifarios": ${JSON.stringify(nav.tarifarios)},`;
  if (src.split(navAnchor).length - 1 !== 1) throw new Error(`${lang}: ancla navKeys x${src.split(navAnchor).length - 1}`);
  src = src.replace(navAnchor, `${navAnchor}\n        "agendaDetalle": ${JSON.stringify(nav.agendaDetalle)},`);

  // 2. Namespace "AgendaDetalle" antes de "Agenda".
  const agendaAnchor = `\n  "Agenda": {`;
  if (src.split(agendaAnchor).length - 1 !== 1) throw new Error(`${lang}: ancla Agenda x${src.split(agendaAnchor).length - 1}`);
  const block = `  "AgendaDetalle": ` + JSON.stringify(ns, null, 2).split("\n").map((l, i) => (i === 0 ? l : "  " + l)).join("\n") + ",";
  src = src.replace(agendaAnchor, `\n${block}\n  "Agenda": {`);

  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (
    check.Sidebar.agendaDetalle !== nav.agendaDetalle ||
    check.AgendaDetalle.title !== ns.title ||
    check.Settings.rolesConfig.navKeys.agendaDetalle !== nav.agendaDetalle
  ) {
    throw new Error(`${lang}: verificación falló`);
  }
  console.log(`${lang}: ok (AgendaDetalle + menú)`);
}
console.log("Listo.");
