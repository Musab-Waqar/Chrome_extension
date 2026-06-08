# 🌐 UniScout — AI University Intelligence Crawler

<p align="center">
  <img src="https://img.shields.io/badge/Chrome-Extension-blue?style=for-the-badge&logo=google-chrome">
  <img src="https://img.shields.io/badge/Manifest%20V3-Ready-green?style=for-the-badge">
  <img src="https://img.shields.io/badge/AI-Web%20Crawler-purple?style=for-the-badge">
  <img src="https://img.shields.io/badge/Status-Active-success?style=for-the-badge">
</p>

<p align="center">
  🚀 <b>Multi-University AI Crawler that extracts admissions, fees, hostels, departments & more in real-time.</b>
</p>

---

## 📌 Overview

**UniScout** is a powerful Chrome Extension that acts like a **mini AI web intelligence engine** for universities.

It crawls multiple university websites simultaneously and converts unstructured web pages into structured academic data.

---

## ✨ Features

### 🌍 Multi-University Crawling
- Crawl multiple universities at once
- Supports:
  - NU
  - FAST
  - LUMS
  - UET
  - Any `.edu.pk` domain

---

### ⚡ Parallel Crawling Engine
- Background worker system
- Multiple tabs run in parallel
- Controlled concurrency (safe browser performance)

---

### 🧠 Smart Data Extraction

Extracts structured academic intelligence:

- 🎓 Admissions (eligibility, entry tests, deadlines)
- 💰 Fee structures (semester, tuition, admission fees)
- 🏫 Departments & programs
- 🏠 Hostels (boys & girls)
- 📅 Academic schedules (midterms, finals, calendar)
- 📞 Contact info (emails, phones)
- 🌍 Links, rankings & references

---

## 📦 Output Format

```json
{
  "meta": {
    "totalSites": 4,
    "timestamp": "2026-01-01"
  },
  "universities": [
    {
      "url": "https://www.nu.edu.pk/",
      "admission": [],
      "fees": [],
      "hostels": [],
      "departments": [],
      "schedule": [],
      "contact": [],
      "links": []
    }
  ]
}
