(() => {
  const API_BASE = '/api';

  const ALLOWED_TRANSITIONS = {
    Applied: ['Review', 'Interview', 'Rejected'],
    Review: ['Interview', 'Offer', 'Rejected'],
    Interview: ['Offer', 'Rejected'],
    Offer: ['Rejected'],
    Rejected: ['Review'],
    Withdrawn: [],
  };

  const ATS_STAGES = ['Applied', 'Review', 'Interview', 'Offer'];
  const PUBLIC_VIEWS = ['auth', 'companies', 'about', 'contact'];

  const state = {
    token: localStorage.getItem('jp_token') || '',
    user: null,
    seekerProfile: null,
    companyProfile: null,
    currentView: 'auth',
    jobsPage: 1,
    jobsCache: [],
    selectedJobId: null,
    companyFilterId: '',
    savedJobIds: new Set(),
    appliedJobIds: new Map(), // jobId -> status
    myApplicationsCache: [],
    seekerAppFilter: 'all',
    matchedAlertsCache: [],
    employerJobsCache: [],
    activeApplicantsJobId: null,
    activeApplicantsData: null,
    applicantsStageFilter: 'all',
    adminUsersCache: [],
    candidateLookup: new Map(),
  };

  const $ = (id) => document.getElementById(id);

  // Safe HTML escaping
  const esc = (str) =>
    String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const getInitials = (name = 'JH') =>
    String(name)
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'JH';

  // Philippine Peso (PHP) default currency formatter
  const formatMoney = (val, currency = 'PHP') => {
    const num = Number(val || 0);
    const code = (currency || 'PHP').toUpperCase();
    if (code === 'PHP') return `₱${num.toLocaleString('en-PH')}`;
    if (code === 'USD') return `$${num.toLocaleString('en-US')}`;
    return `${code} ${num.toLocaleString()}`;
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return 'N/A';
    return new Date(dateStr).toLocaleDateString('en-PH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const formatRelativeDays = (dateStr) => {
    if (!dateStr) return 'Recently';
    const diffMs = Date.now() - new Date(dateStr).getTime();
    const days = Math.max(0, Math.floor(diffMs / 86400000));
    if (days === 0) return 'Posted today';
    if (days === 1) return '1 day ago';
    return `${days} days ago`;
  };

  // Skill match engine (powers LinkedIn / JobStreet match % & automated alerts)
  const computeSkillMatch = (jobSkills = [], candidateSkills = []) => {
    const jList = (jobSkills || []).map((s) => String(s).trim()).filter(Boolean);
    const cSet = new Set((candidateSkills || []).map((s) => String(s).trim().toLowerCase()));
    if (!jList.length || !cSet.size) {
      return { percent: 0, matched: [], missing: jList };
    }
    const matched = [];
    const missing = [];
    for (const sk of jList) {
      if (cSet.has(sk.toLowerCase())) matched.push(sk);
      else missing.push(sk);
    }
    const percent = Math.round((matched.length / jList.length) * 100);
    return { percent, matched, missing };
  };

  const computeProfileStrength = (p) => {
    if (!p) return 20;
    const checks = [
      Boolean(p.headline),
      Boolean(p.bio),
      Boolean(p.location),
      Array.isArray(p.skills) && p.skills.length >= 2,
      Boolean(p.resumeUrl),
      Number(p.experienceYears) >= 0 && p.experienceYears !== undefined,
      Boolean(p.expectedSalary),
      Boolean(p.portfolioUrl || p.linkedinUrl),
    ];
    const done = checks.filter(Boolean).length;
    return Math.round((done / checks.length) * 100);
  };

  // Toast helper
  const showToast = (message, type = 'info') => {
    const container = $('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
  };

  let welcomeMascotTimeout;
  const showWelcomeMascot = () => {
    const mascot = $('welcomeMascot');
    if (!mascot || !state.user) return;
    const name = state.user.nickname?.trim() || state.user.name?.trim().split(/\s+/)[0] || 'Hunter';
    $('welcomeMascotName').textContent = name;
    mascot.setAttribute('aria-hidden', 'false');
    mascot.classList.add('visible');
    clearTimeout(welcomeMascotTimeout);
    welcomeMascotTimeout = setTimeout(() => {
      mascot.classList.remove('visible');
      mascot.setAttribute('aria-hidden', 'true');
    }, 5200);
  };

  // Fetch helper
  const api = async (path, options = {}) => {
    const headers = options.headers ? { ...options.headers } : {};
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    if (!(options.body instanceof FormData) && options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail =
        Array.isArray(data.errors) && data.errors.length
          ? `${data.message}: ${data.errors.map((e) => e.message).join(', ')}`
          : data.message || `Request failed (${res.status})`;
      throw new Error(detail);
    }
    return data;
  };

  // Modal helpers
  const openModal = (id) => $(id).classList.remove('hidden');
  const closeModal = (id) => $(id).classList.add('hidden');

  // Auth mode switch on index page
  const setAuthMode = (mode = 'login') => {
    const isLogin = mode === 'login';
    $('authPanelTitle').textContent = isLogin ? 'Sign In to JobHunters' : 'Create Your Free Account';
    $('authPanelSub').textContent = isLogin
      ? 'Unlock split-pane job search, credential alerts, and live ATS tracking.'
      : 'Join JobHunters PH to receive skill-matched PHP (₱) job alerts or hire talent.';
    $('switchLogin').classList.toggle('active', isLogin);
    $('switchRegister').classList.toggle('active', !isLogin);
    $('loginForm').classList.toggle('hidden', !isLogin);
    $('registerForm').classList.toggle('hidden', isLogin);
  };

  const focusAuthCard = (mode = 'login') => {
    setAuthMode(mode);
    switchView('auth');
    const card = $('authCardAnchor');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const activateSubtab = (sectionId, subtabId) => {
    const section = $(sectionId);
    if (!section) return;
    section.querySelectorAll('.sub-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.subtab === subtabId);
    });
    section.querySelectorAll('.sub-panel').forEach((p) => {
      p.classList.toggle('active', p.id === subtabId);
    });
  };

  // Navigation with strict auth gate for Browse Jobs & Dashboards
  const switchView = (viewName) => {
    if (!state.user && !PUBLIC_VIEWS.includes(viewName)) {
      showToast('Please sign in or register first to browse jobs.', 'info');
      viewName = 'auth';
    }

    if (state.user && viewName === 'auth') {
      viewName = state.user.role === 'employer' ? 'emp-jobs' : state.user.role === 'admin' ? 'admin' : 'jobs';
    }

    if (state.user?.role === 'employer' && ['jobs', 'companies', 'about', 'employer'].includes(viewName)) {
      viewName = 'emp-jobs';
    }

    state.currentView = viewName;
    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${viewName}`);
    });
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    if (viewName === 'jobs') loadJobs();
    if (viewName === 'companies') loadCompanies();
    if (viewName === 'seeker') loadSeekerDashboard();
    if (viewName === 'emp-jobs') loadEmployerJobs();
    if (viewName === 'emp-create-job') loadMyCompanyForm();
    if (viewName === 'emp-talent') loadTalentCandidates();
    if (viewName === 'emp-company') loadMyCompanyForm();
    if (viewName === 'admin') loadAdminDashboard();
    if (viewName === 'admin-companies' || viewName === 'admin-users') loadAdminDashboard();
    if (viewName === 'admin-jobs') loadAdminJobs();
  };

  const updateAuthUI = () => {
    const loggedIn = Boolean(state.user);
    const isSeeker = loggedIn && state.user.role === 'job_seeker';
    const isEmployer = loggedIn && state.user.role === 'employer';
    const isAdmin = loggedIn && state.user.role === 'admin';

    $('navAuth').classList.toggle('hidden', loggedIn);
    $('navUser').classList.toggle('hidden', !loggedIn);
    $('navAlertsBtn').classList.toggle('hidden', !isSeeker);

    // Home is reachable through the brand; keep the header focused on useful destinations.
    $('tabAuth').classList.add('hidden');
    $('tabJobs').classList.toggle('hidden', !loggedIn || isEmployer || isAdmin);
    $('tabSeeker').classList.toggle('hidden', !isSeeker);

    $('tabEmpJobs').classList.toggle('hidden', !isEmployer);
    $('tabEmpCreateJob').classList.toggle('hidden', !isEmployer);
    $('tabEmpTalent').classList.toggle('hidden', !isEmployer);
    $('tabEmpCompany').classList.toggle('hidden', !isEmployer);

    $('tabAdmin').classList.toggle('hidden', !isAdmin);
    $('tabAdminCompanies').classList.toggle('hidden', !isAdmin);
    $('tabAdminUsers').classList.toggle('hidden', !isAdmin);
    $('tabAdminJobs').classList.toggle('hidden', !isAdmin);

    // Hide public marketing tabs for Employers so their 4 dedicated pages own the navbar cleanly
    $('tabCompanies').classList.add('hidden');
    $('tabAbout').classList.toggle('hidden', isSeeker || isEmployer || isAdmin);
    $('tabContact').classList.toggle('hidden', isEmployer || isAdmin);

    if (loggedIn) {
      const displayName = state.user.nickname?.trim() || state.user.name;
      const avatarEl = $('currentUserAvatar');
      if (state.user.avatarUrl) {
        avatarEl.innerHTML = `<img src="${esc(state.user.avatarUrl)}" alt="${esc(displayName)}" class="user-avatar-img" />`;
      } else {
        avatarEl.textContent = getInitials(displayName);
      }
      $('currentUserName').textContent = displayName;
      $('currentUserRole').textContent = state.user.role.replace('_', ' ');
    }
  };

  // ---------- ACCOUNT / EMPLOYER PROFILE MODAL (PHOTO & NICKNAME) ----------
  const renderAccountProfilePreview = () => {
    const el = $('accountProfilePreview');
    if (!el || !state.user) return;
    const displayName = state.user.nickname?.trim() || state.user.name;
    const avatarInner = state.user.avatarUrl
      ? `<img src="${esc(state.user.avatarUrl)}" alt="${esc(displayName)}" class="user-avatar-img" />`
      : esc(getInitials(displayName));

    el.innerHTML = `
      <div class="account-avatar-xl">${avatarInner}</div>
      <div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <strong style="font-size:1.15rem;">${esc(displayName)}</strong>
          <span class="role-badge">${esc(state.user.role.replace('_', ' '))}</span>
        </div>
        <div style="font-size:0.86rem; color:#dbeafe; margin-top:2px;">
          ${esc(state.user.name)}${state.user.jobTitle ? ` • ${esc(state.user.jobTitle)}` : ''}
        </div>
        <div style="font-size:0.8rem; color:#fbcfe8; margin-top:2px;">${esc(state.user.email)}</div>
      </div>
    `;
  };

  const openAccountProfileModal = () => {
    if (!state.user) return;
    $('accNickname').value = state.user.nickname || '';
    $('accFullName').value = state.user.name || '';
    $('accJobTitle').value = state.user.jobTitle || '';
    renderAccountProfilePreview();
    openModal('accountProfileModal');
  };

  // ---------- VISUAL RESUME / CV & PORTFOLIO VIEWERS ----------
  const registerCandidateData = (key, data) => {
    if (!key) return;
    state.candidateLookup.set(String(key), data);
  };

  const getPortfolioProjectsForCandidate = (cand) => {
    const email = (cand.email || '').toLowerCase();
    if (email.includes('alice')) {
      return [
        {
          cls: 't1',
          tag: 'Full-Stack API',
          metric: '99.9% Uptime • 15/15 Jest Tests',
          title: 'JobHunters PH Recruitment Platform',
          desc: 'Built modular Express.js + MongoDB REST APIs with JWT RBAC, 4-stage ATS tracking, Multer CV uploads, and responsive frontend.',
          skills: ['Node.js', 'Express', 'MongoDB', 'React'],
        },
        {
          cls: 't2',
          tag: 'FinTech Dashboard',
          metric: '45k+ Monthly PH Users',
          title: 'Manila PayFlow Analytics Suite',
          desc: 'Real-time Philippine Peso (₱) settlement dashboard with role-based permissions, CSV exports, and TypeScript microservices.',
          skills: ['TypeScript', 'React', 'Node.js', 'Docker'],
        },
        {
          cls: 't3',
          tag: 'Cloud Microservice',
          metric: '< 35ms Avg Latency',
          title: 'WebCraft Inventory & Webhook Engine',
          desc: 'Event-driven inventory sync platform supporting multi-branch Metro Manila warehouses with Redis caching and automated alerts.',
          skills: ['Node.js', 'MongoDB', 'Docker', 'REST API'],
        },
      ];
    }
    if (email.includes('bob')) {
      return [
        {
          cls: 't1',
          tag: 'Cloud Infra',
          metric: '2M+ Daily API Requests',
          title: 'APAC Multi-Region Kubernetes Auto-Scaler',
          desc: 'Designed fault-tolerant EKS clusters with Terraform, horizontal pod autoscaling, and automated blue-green deployments.',
          skills: ['Kubernetes', 'AWS', 'Docker', 'Python'],
        },
        {
          cls: 't2',
          tag: 'CI/CD Pipeline',
          metric: '70% Faster Deployments',
          title: 'Zero-Downtime Microservice Delivery Mesh',
          desc: 'End-to-end GitHub Actions & container security pipeline with canary rollbacks and Prometheus/Grafana observability.',
          skills: ['AWS', 'Node.js', 'PostgreSQL', 'CI/CD'],
        },
        {
          cls: 't3',
          tag: 'Data Engineering',
          metric: '99.99% Data Durability',
          title: 'Distributed Telemetry & Log Aggregator',
          desc: 'High-throughput MongoDB + PostgreSQL ingestion service indexing real-time infrastructure metrics for Cebu cloud teams.',
          skills: ['Python', 'MongoDB', 'PostgreSQL', 'AWS'],
        },
      ];
    }
    if (email.includes('carol')) {
      return [
        {
          cls: 't1',
          tag: 'Design System',
          metric: '32 Reusable UI Components',
          title: 'Sakura UI — React Component Library',
          desc: 'Accessible, mobile-first component kit featuring responsive forms, theme tokens, modals, and interactive data tables.',
          skills: ['React', 'JavaScript', 'CSS', 'HTML'],
        },
        {
          cls: 't2',
          tag: 'E-Commerce UI',
          metric: '+38% Mobile Conversion',
          title: 'Manila Craft — Local Artisan Storefront',
          desc: 'Modern storefront for Philippine handmade products with PHP (₱) cart checkout, search filters, and clean responsive layouts.',
          skills: ['React', 'Node.js', 'CSS', 'REST API'],
        },
        {
          cls: 't3',
          tag: 'Web Portal',
          metric: '100 Lighthouse Accessibility',
          title: 'UP Campus Student Activities Hub',
          desc: 'Interactive event directory and registration portal built with semantic HTML, modern CSS Grid, and Node.js backend endpoints.',
          skills: ['JavaScript', 'HTML', 'CSS', 'Node.js'],
        },
      ];
    }

    const sk = cand.skills && cand.skills.length ? cand.skills : ['JavaScript', 'Node.js', 'MongoDB'];
    return [
      {
        cls: 't1',
        tag: 'Featured Project',
        metric: 'Production Ready',
        title: `${cand.name}'s Core Web Application`,
        desc: `Full-stack application showcasing ${sk.slice(0, 3).join(', ')} with clean architecture and responsive design.`,
        skills: sk.slice(0, 4),
      },
      {
        cls: 't2',
        tag: 'API & Backend',
        metric: 'RESTful Design',
        title: 'Scalable API & Database Architecture',
        desc: 'Designed secure authentication, input validation, and structured MongoDB data modeling for real-world workflows.',
        skills: sk.slice(0, 3),
      },
      {
        cls: 't3',
        tag: 'UI Showcase',
        metric: 'Responsive UX',
        title: 'Interactive Dashboard Prototype',
        desc: 'Clean user interface demonstrating filtering, live status tracking, and intuitive candidate/admin ergonomics.',
        skills: sk.slice(0, 3),
      },
    ];
  };

  const openCvViewer = (key) => {
    const cand = state.candidateLookup.get(String(key));
    if (!cand) return showToast('Candidate CV details not available.', 'error');

    const isLocalPdf = cand.resumeUrl && cand.resumeUrl.startsWith('/uploads/resumes/') && cand.resumeUrl.toLowerCase().endsWith('.pdf');
    const filename = (cand.resumeUrl || `${cand.name.toLowerCase().replace(/\s+/g, '-')}-cv.pdf`).split('/').pop();

    $('cvModalTitle').textContent = `Resume / CV — ${cand.name}`;
    $('cvModalSub').textContent = `${cand.headline || 'Candidate'} • ${cand.location || 'Philippines'} • File: ${filename}`;

    if (isLocalPdf) {
      $('cvModalBody').innerHTML = `
        <div class="cv-toolbar">
          <span class="verified-badge">✓ Uploaded PDF Document (${esc(filename)})</span>
          <div style="display:flex; gap:8px;">
            <a href="${esc(cand.resumeUrl)}" target="_blank" rel="noopener" class="btn btn-pink btn-sm">Open Full PDF ↗</a>
            <button type="button" class="btn btn-outline btn-sm" data-view-portfolio="${esc(key)}">View Portfolio</button>
          </div>
        </div>
        <iframe src="${esc(cand.resumeUrl)}" class="cv-pdf-frame" title="Candidate Resume PDF"></iframe>
      `;
      openModal('cvViewerModal');
      return;
    }

    const expList = (cand.experience && cand.experience.length)
      ? cand.experience
      : [
          {
            title: cand.headline || 'Software Developer',
            company: 'Philippine Tech Studio',
            location: cand.location || 'Metro Manila',
            startDate: new Date(Date.now() - Math.max(1, cand.experienceYears || 1) * 365 * 86400000),
            current: true,
            description: cand.bio || 'Delivered scalable web applications, REST APIs, and responsive user interfaces.',
          },
        ];

    const eduList = (cand.education && cand.education.length)
      ? cand.education
      : [
          {
            degree: 'B.S. Information Technology / Computer Science',
            institution: 'Philippine State University',
            startYear: 2018,
            endYear: 2022,
          },
        ];

    const expHtml = expList
      .map((ex) => {
        const startYr = ex.startDate ? new Date(ex.startDate).getFullYear() : '2022';
        const endYr = ex.current ? 'Present' : ex.endDate ? new Date(ex.endDate).getFullYear() : 'Present';
        return `
          <div class="cv-entry">
            <div class="cv-entry-head">
              <strong>${esc(ex.title)}</strong>
              <span class="muted">${startYr} – ${endYr}</span>
            </div>
            <div class="cv-entry-sub">${esc(ex.company)}${ex.location ? ` • ${esc(ex.location)}` : ''}</div>
            ${ex.description ? `<p>${esc(ex.description)}</p>` : ''}
          </div>
        `;
      })
      .join('');

    const eduHtml = eduList
      .map(
        (ed) => `
        <div class="cv-entry">
          <div class="cv-entry-head">
            <strong>${esc(ed.degree)}${ed.fieldOfStudy ? ` (${esc(ed.fieldOfStudy)})` : ''}</strong>
            <span class="muted">${ed.startYear || ''} – ${ed.endYear || 'Present'}</span>
          </div>
          <div class="cv-entry-sub">${esc(ed.institution)}</div>
        </div>
      `
      )
      .join('');

    const skillsHtml = (cand.skills || [])
      .map((s) => `<span class="cv-side-skill">${esc(s)}</span>`)
      .join('');

    $('cvModalBody').innerHTML = `
      <div class="cv-toolbar">
        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
          <span class="verified-badge">✓ Verified Candidate CV Preview</span>
          <span class="pill">${esc(filename)}</span>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-outline btn-sm" data-view-portfolio="${esc(key)}">View Portfolio Showcase</button>
          <button type="button" class="btn btn-pink btn-sm" id="btnPrintCv">Print / Save PDF</button>
        </div>
      </div>

      <div class="cv-sheet">
        <aside class="cv-sidebar">
          <div class="cv-photo-badge">
            ${
              cand.avatarUrl
                ? `<img src="${esc(cand.avatarUrl)}" alt="${esc(cand.name)}" class="user-avatar-img" />`
                : esc(getInitials(cand.name))
            }
          </div>

          <div class="cv-side-section">
            <h5>Contact Details</h5>
            <ul class="cv-contact-list">
              <li><strong>Email:</strong> ${esc(cand.email || 'candidate@jobhunters.ph')}</li>
              <li><strong>Phone:</strong> ${esc(cand.phone || '+63 917 555 0100')}</li>
              <li><strong>Location:</strong> ${esc(cand.location || 'Philippines')}</li>
              ${cand.portfolioUrl ? `<li><strong>Portfolio:</strong> ${esc(cand.portfolioUrl.replace(/^https?:\/\//, ''))}</li>` : ''}
              ${cand.linkedinUrl ? `<li><strong>LinkedIn:</strong> ${esc(cand.linkedinUrl.replace(/^https?:\/\//, ''))}</li>` : ''}
            </ul>
          </div>

          <div class="cv-side-section">
            <h5>Core Skills</h5>
            <div class="cv-side-skills">${skillsHtml || '<span class="cv-side-skill">Web Development</span>'}</div>
          </div>

          <div class="cv-side-section">
            <h5>Career Preferences</h5>
            <ul class="cv-contact-list">
              <li><strong>Experience:</strong> ${Number(cand.experienceYears || 0)} Year(s)</li>
              ${cand.expectedSalary ? `<li><strong>Expected:</strong> ${formatMoney(cand.expectedSalary)} / mo</li>` : ''}
              <li><strong>Status:</strong> ${cand.isOpenToWork === false ? 'Passive' : 'Open to Work'}</li>
            </ul>
          </div>
        </aside>

        <div class="cv-main">
          <div class="cv-main-head">
            <div>
              <h2>${esc(cand.name)}</h2>
              <div class="cv-main-headline">${esc(cand.headline || 'Software Professional')}</div>
            </div>
            <span class="cv-doc-tag">Curriculum Vitae</span>
          </div>

          <div class="cv-block">
            <h4>Professional Summary</h4>
            <p>${esc(cand.bio || 'Dedicated software professional seeking impactful engineering roles in the Philippines.')}</p>
          </div>

          <div class="cv-block">
            <h4>Work Experience</h4>
            ${expHtml}
          </div>

          <div class="cv-block">
            <h4>Education</h4>
            ${eduHtml}
          </div>
        </div>
      </div>
    `;

    const printBtn = $('btnPrintCv');
    if (printBtn) {
      printBtn.addEventListener('click', () => window.print());
    }

    openModal('cvViewerModal');
  };

  const openPortfolioViewer = (key) => {
    const cand = state.candidateLookup.get(String(key));
    if (!cand) return showToast('Candidate portfolio not available.', 'error');

    const domain = (cand.portfolioUrl || `https://${cand.name.toLowerCase().replace(/\s+/g, '')}.dev`).replace(/^https?:\/\//, '');
    const projects = getPortfolioProjectsForCandidate(cand);

    $('portfolioModalTitle').textContent = `Portfolio — ${cand.name}`;
    $('portfolioModalSub').textContent = `${cand.headline || 'Developer'} • ${domain}`;

    const projectsHtml = projects
      .map(
        (pr) => `
        <article class="project-card">
          <div class="project-thumb ${pr.cls}">
            <span class="project-tag">${esc(pr.tag)}</span>
            <span class="project-metric">${esc(pr.metric)}</span>
          </div>
          <div class="project-body">
            <h4>${esc(pr.title)}</h4>
            <p>${esc(pr.desc)}</p>
            <div class="skills-wrap">
              ${pr.skills.map((s) => `<span class="pill pill-skill">${esc(s)}</span>`).join('')}
            </div>
          </div>
        </article>
      `
      )
      .join('');

    $('portfolioModalBody').innerHTML = `
      <div class="portfolio-hero">
        <div>
          <span class="portfolio-domain-pill">🌐 ${esc(domain)}</span>
          <h2>${esc(cand.name)} — Featured Work</h2>
          <p style="margin:0; font-size:0.88rem; color:#dbeafe;">${esc(cand.headline || '')} • ${esc(cand.location || 'Philippines')} • ${Number(cand.experienceYears || 0)} yrs experience</p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-pink btn-sm" data-view-cv="${esc(key)}">View Full Resume / CV</button>
        </div>
      </div>

      <div class="portfolio-grid">${projectsHtml}</div>

      <div class="card mt-16" style="padding:14px 16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div class="skills-wrap">
          ${(cand.skills || []).map((s) => `<span class="pill pill-matched">✓ ${esc(s)}</span>`).join('')}
        </div>
        <span class="muted">${esc(cand.email || '')}${cand.linkedinUrl ? ` • ${esc(cand.linkedinUrl.replace(/^https?:\/\//, ''))}` : ''}</span>
      </div>
    `;

    openModal('portfolioViewerModal');
  };

  // Sync seeker bookmarks, applied jobs & automated credential alerts
  const syncSeekerContext = async () => {
    if (!state.user || state.user.role !== 'job_seeker') {
      state.savedJobIds = new Set();
      state.appliedJobIds = new Map();
      state.matchedAlertsCache = [];
      if ($('jobAlertsBanner')) $('jobAlertsBanner').classList.add('hidden');
      return;
    }

    try {
      const [savedRes, appsRes, openJobsRes] = await Promise.all([
        api('/saved-jobs?limit=50'),
        api('/applications/me?limit=50'),
        api('/jobs?limit=50&sort=newest'),
      ]);

      state.savedJobIds = new Set(
        (savedRes.data.savedJobs || []).map((s) => s.job?._id || s.job).filter(Boolean)
      );

      state.myApplicationsCache = appsRes.data.applications || [];
      state.appliedJobIds = new Map();
      state.myApplicationsCache.forEach((a) => {
        const jId = a.job?._id || a.job;
        if (jId) state.appliedJobIds.set(jId, a.status);
      });

      const seekerSkills = state.seekerProfile?.skills || [];
      const expectedSal = Number(state.seekerProfile?.expectedSalary || 0);
      const openJobs = openJobsRes.data.jobs || [];

      const matched = openJobs
        .map((job) => {
          const match = computeSkillMatch(job.skills, seekerSkills);
          const salaryAligned = !expectedSal || Number(job.salary?.max || 0) >= expectedSal * 0.85;
          return { job, match, salaryAligned };
        })
        .filter((item) => item.match.matched.length > 0)
        .sort((a, b) => b.match.percent - a.match.percent || b.match.matched.length - a.match.matched.length);

      state.matchedAlertsCache = matched;
      $('navAlertsCount').textContent = matched.length;
      if ($('seekerAlertsTabCount')) $('seekerAlertsTabCount').textContent = matched.length;
      renderAlertsBanner();
    } catch (err) {
      // Non-blocking background sync
    }
  };

  const renderAlertsBanner = () => {
    const banner = $('jobAlertsBanner');
    if (!banner) return;
    if (!state.user || state.user.role !== 'job_seeker' || !state.matchedAlertsCache.length) {
      banner.classList.add('hidden');
      return;
    }

    const top = state.matchedAlertsCache[0];
    const unappliedMatches = state.matchedAlertsCache.filter((m) => !state.appliedJobIds.has(m.job._id));
    const count = state.matchedAlertsCache.length;

    banner.classList.remove('hidden');
    banner.innerHTML = `
      <div class="alerts-banner-left">
        <div class="alerts-icon-circle">
          <svg class="svg-icon-md" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
        </div>
        <div>
          <div class="alerts-banner-title">Automated Credential Alert: ${count} Open Position${count > 1 ? 's' : ''} Align With Your Skills</div>
          <div class="alerts-banner-sub">Top match: <strong>${esc(top.job.title)}</strong> (${top.match.percent}% match • ${esc(top.match.matched.join(', '))})${unappliedMatches.length ? ` • ${unappliedMatches.length} ready for Easy Apply` : ''}</div>
        </div>
      </div>
      <div class="alerts-banner-actions">
        <button type="button" class="btn btn-pink btn-sm" id="btnOpenAlertsFromBanner">View All ${count} Alerts</button>
      </div>
    `;

    const btn = $('btnOpenAlertsFromBanner');
    if (btn) {
      btn.addEventListener('click', () => {
        switchView('seeker');
        activateSubtab('view-seeker', 'seeker-alerts');
      });
    }
  };

  const loadCurrentUser = async () => {
    if (!state.token) {
      state.user = null;
      state.seekerProfile = null;
      state.companyProfile = null;
      updateAuthUI();
      return;
    }

    try {
      const res = await api('/auth/me');
      state.user = res.data.user;
      state.seekerProfile = res.data.seekerProfile || null;
      state.companyProfile = res.data.companyProfile || null;
    } catch (err) {
      state.token = '';
      localStorage.removeItem('jp_token');
      state.user = null;
    }
    updateAuthUI();
    if (state.user?.role === 'job_seeker') {
      await syncSeekerContext();
    }
  };

  // ---------- JOBS (JOBSTREET / LINKEDIN SPLIT-PANE EXPLORER) ----------
  const renderJobDetailContent = (job, containerEl, isInlinePane = false) => {
    const currency = job.salary?.currency || 'PHP';
    const isSeeker = state.user && state.user.role === 'job_seeker';
    const defaultResume = state.seekerProfile?.resumeUrl || '';
    const isSaved = state.savedJobIds.has(job._id);
    const appliedStatus = state.appliedJobIds.get(job._id);
    const match = isSeeker ? computeSkillMatch(job.skills, state.seekerProfile?.skills || []) : null;
    const matchedLower = new Set((match?.matched || []).map((s) => s.toLowerCase()));

    const skillsHtml = (job.skills || [])
      .map((s) => {
        const isHit = matchedLower.has(String(s).toLowerCase());
        return `<span class="pill ${isHit ? 'pill-matched' : 'pill-skill'}">${isHit ? '✓ ' : ''}${esc(s)}</span>`;
      })
      .join('');

    const reqs = (job.requirements || []).length
      ? `<div class="detail-section"><h4>Key Requirements</h4><ul>${job.requirements.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`
      : '';
    const resps = (job.responsibilities || []).length
      ? `<div class="detail-section"><h4>Responsibilities</h4><ul>${job.responsibilities.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`
      : '';

    const formId = isInlinePane ? 'inlineApplyJobForm' : 'applyJobForm';
    const resumeId = isInlinePane ? 'inlineApplyResumeUrl' : 'applyResumeUrl';
    const coverId = isInlinePane ? 'inlineApplyCoverLetter' : 'applyCoverLetter';

    let actionBlock = '';
    if (isSeeker && job.status === 'open') {
      if (appliedStatus) {
        actionBlock = `
          <div class="easy-apply-box">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
              <div>
                <strong style="color:var(--sea-midnight);">Already Applied to This Role</strong>
                <div class="muted">Current ATS Stage: <span class="status-badge status-${esc(appliedStatus)}">${esc(appliedStatus)}</span></div>
              </div>
              <button type="button" class="btn btn-outline btn-sm" data-goto-view="seeker">Track in My Dashboard</button>
            </div>
          </div>
        `;
      } else {
        actionBlock = `
          <form id="${formId}" class="easy-apply-box" data-job-id="${job._id}">
            <h4>Easy Apply — Submit Application Materials</h4>
            <div class="form-group">
              <label for="${resumeId}">Resume / CV Material Link</label>
              <input type="text" id="${resumeId}" value="${esc(defaultResume)}" placeholder="https://example.com/my-cv.pdf" required />
            </div>
            <div class="form-group">
              <label for="${coverId}">Cover Letter / Pitch</label>
              <textarea id="${coverId}" rows="3" placeholder="Highlight your relevant experience and why you align with this role..."></textarea>
            </div>
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
              <button type="submit" class="btn btn-pink">Submit Easy Apply</button>
              <button type="button" class="btn btn-outline" data-toggle-save-job="${job._id}">
                ${isSaved ? 'Saved ★' : 'Save Job'}
              </button>
            </div>
          </form>
        `;
      }
    }

    const headerHtml = isInlinePane
      ? `
        <div class="detail-pane-header">
          <div class="company-monogram">${esc(getInitials(job.company?.name || 'JH'))}</div>
          <div style="flex:1; min-width:0;">
            <h2 class="detail-pane-title">${esc(job.title)}</h2>
            <div class="company-line">
              <strong>${esc(job.company?.name || 'Company')}</strong>
              ${job.company?.isVerified ? '<span class="verified-badge">✓ Verified Employer</span>' : ''}
            </div>
            <div class="muted" style="margin-top:3px;">${esc(job.location)} • ${esc(job.workMode)} • ${esc(job.type)} • ${formatRelativeDays(job.createdAt)}</div>
          </div>
          ${
            isSeeker
              ? `<button type="button" class="bookmark-icon-btn ${isSaved ? 'saved' : ''}" data-toggle-save-job="${job._id}" title="${isSaved ? 'Remove Bookmark' : 'Save Job'}">
                  <svg class="svg-icon" viewBox="0 0 24 24" fill="${isSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
                </button>`
              : ''
          }
        </div>
      `
      : '';

    containerEl.innerHTML = `
      ${headerHtml}
      <div class="meta-row" style="margin-bottom:12px;">
        <span class="salary-tag">${formatMoney(job.salary?.min, currency)} – ${formatMoney(job.salary?.max, currency)} / mo</span>
        ${match && match.percent > 0 ? `<span class="match-badge ${match.percent >= 50 ? 'high' : ''}">✓ ${match.percent}% Credential Match</span>` : ''}
        <span class="pill pill-pink">${esc(job.experienceLevel)} level</span>
        <span class="pill">Deadline: ${formatDate(job.applicationDeadline)}</span>
        <span class="pill">${job.applicantsCount || 0} applicant(s)</span>
      </div>

      <div class="detail-section">
        <h4>Required Skills ${match && match.matched.length ? `<span class="muted" style="font-weight:500;">(${match.matched.length} of ${(job.skills || []).length} match your profile)</span>` : ''}</h4>
        <div class="skills-wrap">${skillsHtml}</div>
      </div>

      <div class="detail-section">
        <h4>Role Overview &amp; Description</h4>
        <p>${esc(job.description)}</p>
      </div>
      ${reqs}
      ${resps}
      ${actionBlock}
    `;

    const applyForm = $(formId);
    if (applyForm) {
      applyForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api(`/jobs/${job._id}/applications`, {
            method: 'POST',
            body: JSON.stringify({
              resumeUrl: $(resumeId).value.trim(),
              coverLetter: $(coverId).value.trim(),
            }),
          });
          showToast('Application submitted via Easy Apply!', 'success');
          if (!isInlinePane) closeModal('jobDetailModal');
          await syncSeekerContext();
          await loadJobs(state.jobsPage);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
  };

  const selectJobInSplitPane = async (jobId) => {
    state.selectedJobId = jobId;
    document.querySelectorAll('.job-feed-card').forEach((card) => {
      card.classList.toggle('selected', card.dataset.selectJob === jobId);
    });

    const pane = $('jobDetailPane');
    if (!pane) return;
    pane.innerHTML = '<div class="empty-state">Loading role details...</div>';

    try {
      const res = await api(`/jobs/${jobId}`);
      renderJobDetailContent(res.data.job, pane, true);
    } catch (err) {
      pane.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
    }
  };

  const loadJobs = async (page = state.jobsPage) => {
    if (!state.user) return;
    state.jobsPage = page;
    const params = new URLSearchParams();
    params.set('page', page);
    params.set('limit', 8);

    const kw = $('filterKeyword').value.trim();
    const loc = $('filterLocation').value.trim();
    const type = $('filterType').value;
    const mode = $('filterWorkMode').value;
    const minSal = $('filterMinSalary').value;
    const sort = $('filterSort').value;

    if (kw) params.set('keyword', kw);
    if (loc) params.set('location', loc);
    if (type) params.set('type', type);
    if (mode) params.set('workMode', mode);
    if (minSal) params.set('minSalary', minSal);
    if (sort) params.set('sort', sort);
    if (state.companyFilterId) params.set('company', state.companyFilterId);

    try {
      const res = await api(`/jobs?${params.toString()}`);
      const { jobs } = res.data;
      const meta = res.meta;
      state.jobsCache = jobs;

      $('jobsCountLabel').textContent = state.companyFilterId
        ? `${jobs.length} of ${meta.total} role(s) for company`
        : `${jobs.length} of ${meta.total} active PHP roles`;

      if (!kw && !loc && !type && !mode && !minSal && !state.companyFilterId) {
        $('statOpenJobs').textContent = meta.total;
      }

      if (!jobs.length) {
        $('jobsList').innerHTML =
          '<div class="empty-state">No open jobs match your current filters. Try resetting filters.</div>';
        $('jobDetailPane').innerHTML =
          '<div class="empty-state">Adjust your search criteria to preview matching jobs here.</div>';
        $('jobsPagination').innerHTML = '';
        return;
      }

      const isSeeker = state.user.role === 'job_seeker';
      const seekerSkills = state.seekerProfile?.skills || [];

      if (!state.selectedJobId || !jobs.some((j) => j._id === state.selectedJobId)) {
        state.selectedJobId = jobs[0]._id;
      }

      $('jobsList').innerHTML = jobs
        .map((job) => {
          const companyName = job.company?.name || 'Company';
          const monogram = getInitials(companyName);
          const verified = job.company?.isVerified ? '<span class="verified-badge">✓ Verified</span>' : '';
          const currency = job.salary?.currency || 'PHP';
          const isSelected = job._id === state.selectedJobId;
          const isSaved = state.savedJobIds.has(job._id);
          const appliedStatus = state.appliedJobIds.get(job._id);
          const match = isSeeker ? computeSkillMatch(job.skills, seekerSkills) : null;

          const skillsHtml = (job.skills || [])
            .slice(0, 4)
            .map((s) => `<span class="pill pill-skill">${esc(s)}</span>`)
            .join('');

          return `
            <article class="job-feed-card ${isSelected ? 'selected' : ''}" data-select-job="${job._id}">
              <div class="job-card-top-row">
                <div class="job-card-head" style="flex:1; min-width:0;">
                  <div class="company-monogram">${esc(monogram)}</div>
                  <div style="flex:1; min-width:0;">
                    <h3 class="job-title">${esc(job.title)}</h3>
                    <div class="company-line">${esc(companyName)} ${verified}</div>
                  </div>
                </div>
                ${
                  isSeeker
                    ? `<button type="button" class="bookmark-icon-btn ${isSaved ? 'saved' : ''}" data-toggle-save-job="${job._id}" title="${isSaved ? 'Remove Bookmark' : 'Save Job'}">
                        <svg class="svg-icon" viewBox="0 0 24 24" fill="${isSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
                      </button>`
                    : ''
                }
              </div>

              <div class="meta-row">
                <span class="salary-tag">${formatMoney(job.salary?.min, currency)} – ${formatMoney(job.salary?.max, currency)} / mo</span>
                ${match && match.percent > 0 ? `<span class="match-badge ${match.percent >= 50 ? 'high' : ''}">✓ ${match.percent}% Match</span>` : ''}
                ${appliedStatus ? `<span class="applied-badge">Applied • ${esc(appliedStatus)}</span>` : ''}
              </div>

              <div class="meta-row">
                <span class="pill">${esc(job.location)}</span>
                <span class="pill">${esc(job.workMode)}</span>
                <span class="pill">${esc(job.type)}</span>
              </div>

              <div class="skills-wrap">${skillsHtml}</div>

              <div class="job-card-footer">
                <span class="muted">${formatRelativeDays(job.createdAt)} • ${job.applicantsCount || 0} applicant(s)</span>
                <span style="font-size:0.8rem; font-weight:700; color:var(--sakura-dark);">Inspect →</span>
              </div>
            </article>
          `;
        })
        .join('');

      $('jobsPagination').innerHTML = `
        <button class="btn btn-ghost btn-sm" id="btnPrevJobs" ${!meta.hasPrevPage ? 'disabled' : ''}>Previous</button>
        <span class="muted">Page ${meta.page} of ${meta.totalPages}</span>
        <button class="btn btn-ghost btn-sm" id="btnNextJobs" ${!meta.hasNextPage ? 'disabled' : ''}>Next</button>
      `;

      const prevBtn = $('btnPrevJobs');
      const nextBtn = $('btnNextJobs');
      if (prevBtn) prevBtn.addEventListener('click', () => loadJobs(meta.page - 1));
      if (nextBtn) nextBtn.addEventListener('click', () => loadJobs(meta.page + 1));

      await selectJobInSplitPane(state.selectedJobId);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const openJobDetailModal = async (jobId) => {
    try {
      const res = await api(`/jobs/${jobId}`);
      const { job } = res.data;
      $('detailJobTitle').textContent = job.title;
      $('detailJobSubtitle').textContent = `${job.company?.name || 'Company'} • ${job.location} (${job.workMode}) • ${job.type}`;
      renderJobDetailContent(job, $('jobDetailBody'), false);
      openModal('jobDetailModal');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  // ---------- COMPANIES (PUBLIC) ----------
  const loadCompanies = async () => {
    try {
      const res = await api('/companies?limit=30');
      const { companies } = res.data;
      if ($('statCompanies')) {
        $('statCompanies').textContent = res.meta.total;
      }

      $('companiesGateNotice').innerHTML = state.user
        ? ''
        : '<button class="btn btn-pink btn-sm" data-goto-view="auth">Sign In to Browse Jobs</button>';

      if (!companies.length) {
        $('companiesList').innerHTML = '<div class="empty-state">No companies registered yet.</div>';
        return;
      }

      $('companiesList').innerHTML = companies
        .map(
          (c) => `
          <article class="company-card">
            <div class="job-card-head">
              <div class="company-monogram">${esc(getInitials(c.name))}</div>
              <div style="flex:1;">
                <h3 class="job-title">${esc(c.name)}</h3>
                <div class="company-line">${esc(c.industry)} • ${esc(c.location)}</div>
              </div>
              ${
                c.isVerified
                  ? '<span class="verified-badge">✓ Verified</span>'
                  : '<span class="unverified-badge">Pending</span>'
              }
            </div>
            <p class="muted" style="margin:0;">${esc(c.description)}</p>
            <div class="meta-row">
              <span class="pill">Team Size: ${esc(c.size || 'N/A')}</span>
              ${c.foundedYear ? `<span class="pill">Est. ${c.foundedYear}</span>` : ''}
            </div>
            <div class="job-card-footer">
              ${
                c.website
                  ? `<a href="${esc(c.website)}" target="_blank" rel="noopener" class="muted">Website ↗</a>`
                  : '<span></span>'
              }
              ${
                state.user
                  ? `<button class="btn btn-outline btn-sm" data-filter-company="${c._id}">View Open Roles</button>`
                  : `<button class="btn btn-outline btn-sm" data-goto-view="auth">Sign In to View Roles</button>`
              }
            </div>
          </article>
        `
        )
        .join('');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  // ---------- JOB SEEKER DASHBOARD (PROFILE HIGHLIGHTS + ALERTS + ATS) ----------
  const renderAtsStepper = (status) => {
    const idx = ATS_STAGES.indexOf(status);
    if (idx === -1) return '';
    return `
      <div class="ats-stepper">
        ${ATS_STAGES.map((stage, i) => {
          const cls = i < idx ? 'done' : i === idx ? 'current' : '';
          return `<div class="ats-step ${cls}">${i + 1}. ${stage}</div>`;
        }).join('')}
      </div>
    `;
  };

  const renderSeekerProfileHighlight = () => {
    const el = $('seekerProfileHighlight');
    if (!el || !state.user) return;
    const p = state.seekerProfile || {};
    const strength = computeProfileStrength(p);
    const activeOffersOrInterviews = state.myApplicationsCache.filter((a) =>
      ['Interview', 'Offer'].includes(a.status)
    ).length;
    const skills = (p.skills || [])
      .map((s) => `<span class="pill pill-skill">${esc(s)}</span>`)
      .join('');

    el.innerHTML = `
      <div class="profile-cover-strip"></div>
      <div class="profile-highlight-body">
        <div class="profile-top-row">
          <div class="profile-identity">
            <div class="profile-avatar-lg">${state.user.avatarUrl ? `<img src="${esc(state.user.avatarUrl)}" alt="${esc(state.user.name)}" class="user-avatar-img" />` : esc(getInitials(state.user.name))}</div>
            <div>
              <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                <h2 style="margin:0; font-size:1.3rem; color:var(--sea-midnight);">${esc(state.user.name)}</h2>
                <span class="open-to-work-pill ${p.isOpenToWork === false ? 'closed' : ''}">
                  ${p.isOpenToWork === false ? 'Not Actively Looking' : '● Open to Work'}
                </span>
              </div>
              <div style="font-weight:600; color:var(--sea-royal); font-size:0.94rem;">${esc(p.headline || 'Complete your candidate profile headline')}</div>
              <div class="muted">
                ${esc(p.location || 'Philippines')} • ${Number(p.experienceYears || 0)} yrs experience
                ${p.expectedSalary ? ` • Expected: <strong>${formatMoney(p.expectedSalary)}/mo</strong>` : ''}
              </div>
            </div>
          </div>

          <div class="profile-strength-wrap">
            <div class="profile-strength-head">
              <span>Profile Highlight Strength</span>
              <span>${strength}%</span>
            </div>
            <div class="profile-strength-track">
              <div class="profile-strength-fill" style="width:${strength}%"></div>
            </div>
          </div>
        </div>

        ${p.bio ? `<p class="muted" style="margin:4px 0 10px;">${esc(p.bio)}</p>` : ''}
        ${skills ? `<div class="skills-wrap">${skills}</div>` : ''}

        <div class="profile-kpis-row">
          <div class="mini-kpi">
            <strong>${state.myApplicationsCache.length}</strong>
            <span>Applications Sent</span>
          </div>
          <div class="mini-kpi">
            <strong>${activeOffersOrInterviews}</strong>
            <span>Interviews &amp; Offers</span>
          </div>
          <div class="mini-kpi">
            <strong>${state.savedJobIds.size}</strong>
            <span>Saved Jobs</span>
          </div>
          <div class="mini-kpi">
            <strong>${state.matchedAlertsCache.length}</strong>
            <span>Matched Job Alerts</span>
          </div>
        </div>
      </div>
    `;
  };

  const renderMyApplicationsList = () => {
    const filter = state.seekerAppFilter;
    const filtered = state.myApplicationsCache.filter((app) => {
      if (filter === 'all') return true;
      if (filter === 'Closed') return ['Rejected', 'Withdrawn'].includes(app.status);
      return app.status === filter;
    });

    if (!filtered.length) {
      $('myApplicationsList').innerHTML =
        '<div class="empty-state">No applications found in this stage. Browse Jobs to submit an Easy Apply!</div>';
      return;
    }

    $('myApplicationsList').innerHTML = filtered
      .map((app) => {
        const canWithdraw = !['Withdrawn', 'Rejected'].includes(app.status);
        const timelineHtml = (app.statusHistory || [])
          .map(
            (h) => `
            <div class="timeline-step">
              <strong>${esc(h.status)}</strong> — ${esc(h.note || '')} <span>(${formatDate(h.changedAt)})</span>
            </div>
          `
          )
          .join('');

        return `
          <div class="list-item">
            <div style="flex:1; min-width:260px;">
              <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                <strong>${esc(app.job?.title || 'Job Removed')}</strong>
                <span class="status-badge status-${esc(app.status)}">${esc(app.status)}</span>
              </div>
              <div class="muted">${esc(app.company?.name || '')} • ${esc(app.job?.location || '')} • Applied ${formatDate(app.createdAt)}</div>
              ${renderAtsStepper(app.status)}
              ${
                app.interviewDate
                  ? `<div class="muted" style="color:var(--sakura-dark); font-weight:700; margin-top:4px;">Interview Scheduled: ${formatDate(app.interviewDate)}</div>`
                  : ''
              }
              <div class="timeline">${timelineHtml}</div>
            </div>
            <div>
              ${
                canWithdraw
                  ? `<button class="btn btn-danger btn-sm" data-withdraw-app="${app._id}">Withdraw</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');
  };

  const renderMatchedJobAlerts = () => {
    const container = $('matchedJobAlertsList');
    if (!container) return;
    const skills = state.seekerProfile?.skills || [];
    $('alertsCriteriaSummary').textContent = skills.length
      ? `Automatically matching open roles against your credentials: ${skills.join(', ')}`
      : 'Add skills to your Candidate Profile Highlights to activate personalized job alerts.';

    if (!state.matchedAlertsCache.length) {
      container.innerHTML =
        '<div class="empty-state">No skill-aligned job alerts yet. Add skills like Node.js, React, or MongoDB to your profile!</div>';
      return;
    }

    container.innerHTML = state.matchedAlertsCache
      .map(({ job, match, salaryAligned }) => {
        const currency = job.salary?.currency || 'PHP';
        const appliedStatus = state.appliedJobIds.get(job._id);
        const matchedTags = match.matched
          .map((s) => `<span class="pill pill-matched">✓ ${esc(s)}</span>`)
          .join('');
        const otherTags = match.missing
          .slice(0, 2)
          .map((s) => `<span class="pill pill-skill">${esc(s)}</span>`)
          .join('');

        return `
          <article class="job-card">
            <div class="job-card-head">
              <div class="company-monogram">${esc(getInitials(job.company?.name || 'JH'))}</div>
              <div style="flex:1; min-width:0;">
                <h3 class="job-title">${esc(job.title)}</h3>
                <div class="company-line">${esc(job.company?.name || 'Company')} • ${esc(job.location)}</div>
              </div>
              <span class="match-badge ${match.percent >= 50 ? 'high' : ''}">✓ ${match.percent}% Match</span>
            </div>

            <div class="meta-row">
              <span class="salary-tag">${formatMoney(job.salary?.min, currency)} – ${formatMoney(job.salary?.max, currency)} / mo</span>
              ${salaryAligned ? '<span class="pill pill-matched">Salary Aligned</span>' : ''}
              <span class="pill">${esc(job.workMode)}</span>
            </div>

            <div class="skills-wrap">${matchedTags}${otherTags}</div>

            <div class="job-card-footer">
              ${
                appliedStatus
                  ? `<span class="applied-badge">Applied • ${esc(appliedStatus)}</span>`
                  : `<span class="muted">${match.matched.length} matching skill(s)</span>`
              }
              <button class="btn btn-pink btn-sm" data-open-job="${job._id}">
                ${appliedStatus ? 'View Details' : 'Easy Apply'}
              </button>
            </div>
          </article>
        `;
      })
      .join('');
  };

  const loadSeekerDashboard = async () => {
    await loadMySeekerProfile();
    await syncSeekerContext();
    renderSeekerProfileHighlight();
    renderMyApplicationsList();
    renderMatchedJobAlerts();
    await loadSavedJobs();
  };

  const loadSavedJobs = async () => {
    try {
      const res = await api('/saved-jobs?limit=50');
      const { savedJobs } = res.data;
      const seekerSkills = state.seekerProfile?.skills || [];

      if (!savedJobs.length) {
        $('savedJobsList').innerHTML =
          '<div class="empty-state">No saved jobs yet. Click the bookmark icon on any job card in Browse Jobs to save it.</div>';
        return;
      }

      $('savedJobsList').innerHTML = savedJobs
        .filter((s) => s.job)
        .map((s) => {
          const j = s.job;
          const currency = j.salary?.currency || 'PHP';
          const match = computeSkillMatch(j.skills, seekerSkills);
          return `
            <article class="job-card">
              <div class="job-card-head">
                <div class="company-monogram">${esc(getInitials(j.company?.name || 'JH'))}</div>
                <div style="flex:1; min-width:0;">
                  <h3 class="job-title">${esc(j.title)}</h3>
                  <div class="company-line">${esc(j.company?.name || '')} • ${esc(j.location)}</div>
                </div>
              </div>
              <div class="meta-row">
                ${j.salary ? `<span class="salary-tag">${formatMoney(j.salary.min, currency)} – ${formatMoney(j.salary.max, currency)} / mo</span>` : ''}
                ${match.percent > 0 ? `<span class="match-badge">✓ ${match.percent}% Match</span>` : ''}
              </div>
              <div class="job-card-footer">
                <button class="btn btn-pink btn-sm" data-open-job="${j._id}">View &amp; Easy Apply</button>
                <button class="btn btn-danger btn-sm" data-unsave-job="${j._id}">Remove</button>
              </div>
            </article>
          `;
        })
        .join('');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const loadMySeekerProfile = async () => {
    try {
      const res = await api('/profiles/me');
      const p = res.data.profile;
      state.seekerProfile = p;

      $('profHeadline').value = p.headline || '';
      $('profBio').value = p.bio || '';
      $('profLocation').value = p.location || '';
      $('profExpYears').value = p.experienceYears ?? 0;
      $('profExpectedSalary').value = p.expectedSalary ?? '';
      $('profSkills').value = (p.skills || []).join(', ');
      $('profResumeUrl').value = p.resumeUrl || '';
      $('profPortfolio').value = p.portfolioUrl || '';
      $('profLinkedin').value = p.linkedinUrl || '';
      $('profOpenToWork').checked = p.isOpenToWork !== false;

      registerCandidateData('me', {
        name: state.user?.name || 'Candidate',
        email: state.user?.email || '',
        avatarUrl: state.user?.avatarUrl || '',
        headline: p.headline,
        bio: p.bio,
        location: p.location,
        phone: p.phone,
        experienceYears: p.experienceYears,
        expectedSalary: p.expectedSalary,
        skills: p.skills || [],
        resumeUrl: p.resumeUrl,
        portfolioUrl: p.portfolioUrl,
        linkedinUrl: p.linkedinUrl,
        githubUrl: p.githubUrl,
        education: p.education || [],
        experience: p.experience || [],
        isOpenToWork: p.isOpenToWork,
      });

      $('currentResumeInfo').innerHTML = p.resumeUrl
        ? `Active Resume Material: <strong>${esc(p.resumeFile?.originalName || p.resumeUrl.split('/').pop())}</strong> <button type="button" class="btn btn-outline btn-xs" style="margin-left:8px;" data-view-cv="me">Preview CV</button> <button type="button" class="btn btn-ghost btn-xs" data-view-portfolio="me">Preview Portfolio</button>`
        : 'No resume uploaded or linked yet.';

      $('profileSkillsPreview').innerHTML = (p.skills || []).length
        ? p.skills.map((s) => `<span class="pill pill-matched">✓ ${esc(s)}</span>`).join('')
        : '<span class="muted">No skills added yet.</span>';
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  // ---------- EMPLOYER DASHBOARD (FULL CRUD + TALENT DISCOVERY + ATS REVIEW) ----------
  const loadEmployerDashboard = async () => {
    await Promise.all([loadEmployerJobs(), loadMyCompanyForm(), loadTalentCandidates()]);
  };

  const loadEmployerJobs = async () => {
    try {
      const [jobsRes, empAppsRes] = await Promise.all([
        api('/jobs/my-jobs?limit=50'),
        api('/applications/employer?limit=100'),
      ]);
      const { jobs } = jobsRes.data;
      const allApps = empAppsRes.data.applications || [];
      state.employerJobsCache = jobs;

      const openCount = jobs.filter((j) => j.status === 'open').length;
      const totalApplicants = jobs.reduce((sum, j) => sum + (j.applicantsCount || 0), 0);
      const interviewOrOffer = allApps.filter((a) => ['Interview', 'Offer'].includes(a.status)).length;

      $('employerSummaryGrid').innerHTML = `
        <div class="metric-card">
          <div class="metric-label">Total Job Postings</div>
          <div class="metric-value">${jobs.length}</div>
          <div class="metric-sub">All listings created by your company</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Open Roles</div>
          <div class="metric-value">${openCount}</div>
          <div class="metric-sub">Actively receiving applications</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Total Applicants</div>
          <div class="metric-value">${totalApplicants}</div>
          <div class="metric-sub">Candidates across your postings</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Interviews &amp; Offers</div>
          <div class="metric-value">${interviewOrOffer}</div>
          <div class="metric-sub">Shortlisted candidates in pipeline</div>
        </div>
      `;

      if (!jobs.length) {
        $('employerJobsList').innerHTML =
          '<div class="empty-state">You have not posted any jobs yet. Use "Post a New Job" to publish your first PHP (₱) listing.</div>';
        return;
      }

      $('employerJobsList').innerHTML = jobs
        .map((job) => {
          const currency = job.salary?.currency || 'PHP';
          return `
            <div class="list-item">
              <div>
                <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                  <strong>${esc(job.title)}</strong>
                  <span class="status-badge status-${esc(job.status)}">${esc(job.status)}</span>
                </div>
                <div class="muted">${esc(job.location)} • ${esc(job.workMode)} • ${esc(job.type)} • ${formatMoney(job.salary?.min, currency)}–${formatMoney(job.salary?.max, currency)} • <strong>${job.applicantsCount || 0} applicant(s)</strong></div>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button class="btn btn-pink btn-sm" data-view-applicants="${job._id}">Review Applicants (${job.applicantsCount || 0})</button>
                <button class="btn btn-outline btn-sm" data-edit-job="${job._id}">Edit</button>
                <button class="btn btn-ghost btn-sm" data-toggle-job-status="${job._id}" data-next-status="${job.status === 'open' ? 'closed' : 'open'}">
                  ${job.status === 'open' ? 'Close' : 'Reopen'}
                </button>
                <button class="btn btn-danger btn-sm" data-delete-job="${job._id}">Delete</button>
              </div>
            </div>
          `;
        })
        .join('');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  // LinkedIn Recruiter-Style Candidate Discovery (GET /api/profiles)
  const loadTalentCandidates = async () => {
    const listEl = $('talentCandidatesList');
    if (!listEl) return;

    const params = new URLSearchParams();
    params.set('limit', 30);
    const skill = $('talentSkillFilter')?.value.trim();
    const location = $('talentLocationFilter')?.value.trim();
    const minExp = $('talentMinExpFilter')?.value.trim();
    if (skill) params.set('skills', skill);
    if (location) params.set('location', location);
    if (minExp) params.set('minExperience', minExp);

    try {
      const res = await api(`/profiles?${params.toString()}`);
      const profiles = res.data.candidates || res.data.profiles || [];
      $('talentCountLabel').textContent = `Showing ${profiles.length} suitable candidate profile(s)`;

      if (!profiles.length) {
        listEl.innerHTML =
          '<div class="empty-state">No candidate profiles match your search criteria. Try broadening skills or location.</div>';
        return;
      }

      listEl.innerHTML = profiles
        .map((p) => {
          const candKey = `cand-${p._id}`;
          const name = p.user?.name || 'Candidate';
          const email = p.user?.email || '';
          registerCandidateData(candKey, {
            name,
            email,
            avatarUrl: p.user?.avatarUrl || '',
            headline: p.headline,
            bio: p.bio,
            location: p.location,
            phone: p.phone,
            experienceYears: p.experienceYears,
            expectedSalary: p.expectedSalary,
            skills: p.skills || [],
            resumeUrl: p.resumeUrl,
            portfolioUrl: p.portfolioUrl,
            linkedinUrl: p.linkedinUrl,
            githubUrl: p.githubUrl,
            education: p.education || [],
            experience: p.experience || [],
            isOpenToWork: p.isOpenToWork,
          });
          const skillsHtml = (p.skills || [])
            .map((s) => `<span class="pill pill-skill">${esc(s)}</span>`)
            .join('');
          return `
            <article class="candidate-card">
              <div class="job-card-head">
                <div class="company-monogram">${esc(getInitials(name))}</div>
                <div style="flex:1; min-width:0;">
                  <h3 class="job-title">${esc(name)}</h3>
                  <div class="company-line">${esc(p.headline || 'Job Seeker')}</div>
                  <div class="muted">${esc(p.location || 'Philippines')} • ${Number(p.experienceYears || 0)} yrs exp</div>
                </div>
                <span class="open-to-work-pill ${p.isOpenToWork === false ? 'closed' : ''}">
                  ${p.isOpenToWork === false ? 'Passive' : '● Open to Work'}
                </span>
              </div>

              ${p.bio ? `<p class="muted" style="margin:0;">${esc(p.bio)}</p>` : ''}
              <div class="skills-wrap">${skillsHtml}</div>

              <div class="meta-row">
                ${p.expectedSalary ? `<span class="salary-tag">Expected: ${formatMoney(p.expectedSalary)}/mo</span>` : ''}
                ${email ? `<span class="pill">${esc(email)}</span>` : ''}
              </div>

              <div class="job-card-footer">
                <button type="button" class="btn btn-outline btn-sm" data-view-cv="${esc(candKey)}">View Resume / CV</button>
                <button type="button" class="btn btn-ghost btn-sm" data-view-portfolio="${esc(candKey)}">View Portfolio</button>
              </div>
            </article>
          `;
        })
        .join('');
    } catch (err) {
      listEl.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
    }
  };

  const openEditJobModal = (jobId) => {
    const job = state.employerJobsCache.find((j) => j._id === jobId);
    if (!job) return;
    $('editJobId').value = job._id;
    $('editJobTitle').value = job.title || '';
    $('editJobLocation').value = job.location || '';
    $('editJobType').value = job.type || 'full-time';
    $('editJobWorkMode').value = job.workMode || 'hybrid';
    $('editJobStatus').value = job.status || 'open';
    $('editJobSalaryMin').value = job.salary?.min ?? 0;
    $('editJobSalaryMax').value = job.salary?.max ?? 0;
    $('editJobSkills').value = (job.skills || []).join(', ');
    $('editJobDescription').value = job.description || '';
    openModal('editJobModal');
  };

  const loadMyCompanyForm = async () => {
    try {
      const res = await api('/companies/me');
      const c = res.data.company;
      state.companyProfile = c;

      $('compName').value = c.name || '';
      $('compIndustry').value = c.industry || '';
      $('compLocation').value = c.location || '';
      $('compSize').value = c.size || '11-50';
      $('compWebsite').value = c.website || '';
      $('compEmail').value = c.contactEmail || '';
      $('compDescription').value = c.description || '';
      $('empCompanyVerifyBadge').innerHTML = c.isVerified
        ? '<span class="verified-badge">✓ Verified Employer</span>'
        : '<span class="unverified-badge">Pending Admin Verification</span>';
    } catch (err) {
      // Expected if new employer hasn't created company profile yet
    }
  };

  const renderApplicantsModalBody = () => {
    const data = state.activeApplicantsData;
    if (!data) return;
    const { job, applicants } = data;
    const jobObj = state.employerJobsCache.find((j) => j._id === job._id);
    const jobSkills = jobObj?.skills || [];
    const filter = state.applicantsStageFilter;

    const stages = ['all', 'Applied', 'Review', 'Interview', 'Offer', 'Rejected'];
    const filterPillsHtml = `
      <div class="stage-filter-bar" id="modalStageFilters">
        ${stages
          .map(
            (st) =>
              `<button type="button" class="chip ${filter === st ? 'active' : ''}" data-modal-stage="${st}">${st === 'all' ? 'All Applicants' : st}</button>`
          )
          .join('')}
      </div>
    `;

    const filtered = applicants.filter((a) => filter === 'all' || a.status === filter);

    if (!filtered.length) {
      $('applicantsModalBody').innerHTML = `${filterPillsHtml}<div class="empty-state">No candidates currently in the "${esc(filter)}" stage.</div>`;
      return;
    }

    const cardsHtml = filtered
      .map((app) => {
        const allowed = ALLOWED_TRANSITIONS[app.status] || [];
        const candSkills = app.seekerProfile?.skills || [];
        const match = computeSkillMatch(jobSkills, candSkills);
        const skillsHtml = candSkills
          .map((s) => `<span class="pill pill-skill">${esc(s)}</span>`)
          .join('');

        const controls = allowed.length
          ? `
            <form class="ats-controls-grid" data-update-status-form="${app._id}">
              <select name="status" required>
                ${allowed.map((st) => `<option value="${st}">Advance to: ${st}</option>`).join('')}
              </select>
              <input type="date" name="interviewDate" title="Optional Interview Date" />
              <input type="text" name="note" placeholder="Candidate timeline note (visible to applicant)..." />
              <input type="text" name="employerNotes" value="${esc(app.employerNotes || '')}" placeholder="Private recruiter note (hidden from seeker)..." />
              <div class="full-span" style="display:flex; justify-content:flex-end;">
                <button type="submit" class="btn btn-pink btn-sm">Update ATS Stage</button>
              </div>
            </form>
          `
          : `<div class="muted" style="margin-top:8px;">No further status transitions available (${esc(app.status)}).</div>`;

        const appKey = `app-${app._id}`;
        const sp = app.seekerProfile || {};
        registerCandidateData(appKey, {
          name: app.applicant?.name || 'Candidate',
          email: app.applicant?.email || '',
          avatarUrl: app.applicant?.avatarUrl || '',
          headline: sp.headline,
          bio: sp.bio,
          location: sp.location,
          phone: sp.phone,
          experienceYears: sp.experienceYears,
          expectedSalary: sp.expectedSalary,
          skills: sp.skills || [],
          resumeUrl: app.resumeUrl || sp.resumeUrl,
          portfolioUrl: sp.portfolioUrl,
          linkedinUrl: sp.linkedinUrl,
          githubUrl: sp.githubUrl,
          education: sp.education || [],
          experience: sp.experience || [],
          isOpenToWork: true,
        });

        return `
          <div class="applicant-card">
            <div class="job-card-top">
              <div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <strong>${esc(app.applicant?.name || 'Candidate')}</strong>
                  <span class="muted">(${esc(app.applicant?.email || '')})</span>
                  ${match.percent > 0 ? `<span class="match-badge ${match.percent >= 50 ? 'high' : ''}">✓ ${match.percent}% Skill Match</span>` : ''}
                </div>
                <div class="muted">${esc(sp.headline || '')} • ${Number(sp.experienceYears || 0)} yrs exp • Applied ${formatDate(app.createdAt)}</div>
              </div>
              <span class="status-badge status-${esc(app.status)}">${esc(app.status)}</span>
            </div>
            ${skillsHtml ? `<div class="skills-wrap" style="margin:8px 0;">${skillsHtml}</div>` : ''}
            ${app.coverLetter ? `<p style="margin:6px 0; font-size:0.88rem;">"${esc(app.coverLetter)}"</p>` : ''}
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-top:6px;">
              <button type="button" class="btn btn-outline btn-xs" data-view-cv="${esc(appKey)}">View Resume / CV</button>
              <button type="button" class="btn btn-ghost btn-xs" data-view-portfolio="${esc(appKey)}">View Portfolio</button>
              ${app.interviewDate ? `<span style="color:var(--sakura-dark); font-weight:700; font-size:0.82rem;">• Interview: ${formatDate(app.interviewDate)}</span>` : ''}
            </div>
            ${app.employerNotes ? `<div class="private-note-box"><strong>Private Recruiter Note:</strong> ${esc(app.employerNotes)}</div>` : ''}
            ${controls}
          </div>
        `;
      })
      .join('');

    $('applicantsModalBody').innerHTML = `${filterPillsHtml}${cardsHtml}`;
  };

  const openApplicantsModal = async (jobId) => {
    state.activeApplicantsJobId = jobId;
    state.applicantsStageFilter = 'all';
    try {
      const res = await api(`/jobs/${jobId}/applications?limit=50`);
      state.activeApplicantsData = res.data;
      const { job, statusSummary } = res.data;

      $('applicantsModalTitle').textContent = `Application Review — ${job.title}`;
      const summaryParts = Object.entries(statusSummary || {}).map(([k, v]) => `${k}: ${v}`);
      $('applicantsModalSummary').textContent = summaryParts.length
        ? summaryParts.join(' • ')
        : 'No applications yet';

      renderApplicantsModalBody();
      openModal('applicantsModal');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  // ---------- ADMIN PANEL ----------
  const renderAdminUsersTable = () => {
    const query = ($('adminUserSearch')?.value || '').trim().toLowerCase();
      const roleFilter = $('adminUserRoleFilter')?.value || '';

    const filtered = state.adminUsersCache.filter((u) => {
      if (roleFilter && u.role !== roleFilter) return false;
      if (query) {
        const hay = `${u.name || ''} ${u.email || ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      $('adminUsersBody').innerHTML =
        '<tr><td colspan="5" class="muted" style="text-align:center; padding:18px;">No matching users found.</td></tr>';
      return;
    }

    $('adminUsersBody').innerHTML = filtered
      .map(
        (u) => `
        <tr>
          <td><strong>${esc(u.name)}</strong></td>
          <td>${esc(u.email)}</td>
          <td><span class="pill">${esc(u.role)}</span></td>
          <td>${
            u.isActive
              ? '<span class="verified-badge">✓ Active</span>'
              : '<span class="status-badge status-Rejected">Inactive</span>'
          }</td>
          <td>
            ${
              u._id !== state.user._id
                ? `<button class="btn ${u.isActive ? 'btn-danger' : 'btn-success'} btn-xs" data-toggle-user="${u._id}" data-next-active="${!u.isActive}">
                    ${u.isActive ? 'Deactivate' : 'Activate'}
                  </button>`
                : '<span class="muted">Current Admin</span>'
            }
          </td>
        </tr>
      `
      )
      .join('');
  };

  const loadAdminDashboard = async () => {
    try {
      const [statsRes, usersRes, companiesRes] = await Promise.all([
        api('/admin/stats'),
        api('/admin/users?limit=50'),
        api('/companies?limit=50'),
      ]);

      const stats = statsRes.data;
      state.adminUsersCache = usersRes.data.users || [];

      $('adminStatsGrid').innerHTML = `
        <div class="metric-card">
          <div class="metric-label">Total Users</div>
          <div class="metric-value">${stats.users.total}</div>
          <div class="metric-sub">Seekers: ${stats.users.byRole.job_seeker || 0} • Employers: ${stats.users.byRole.employer || 0}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Companies</div>
          <div class="metric-value">${stats.companies.total}</div>
          <div class="metric-sub">Verified: ${stats.companies.verified}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Job Postings</div>
          <div class="metric-value">${stats.jobs.total}</div>
          <div class="metric-sub">Open: ${stats.jobs.byStatus.open || 0} • Closed: ${stats.jobs.byStatus.closed || 0}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Applications</div>
          <div class="metric-value">${stats.applications.total}</div>
          <div class="metric-sub">Offers: ${stats.applications.byStatus.Offer || 0} • Interviews: ${stats.applications.byStatus.Interview || 0}</div>
        </div>
      `;

      const skills = stats.topInDemandSkills || [];
      const maxCount = skills.length ? Math.max(...skills.map((s) => s.count)) : 1;
      $('adminTopSkills').innerHTML = skills.length
        ? skills
            .map(
              (s) => `
              <div class="skill-bar-row">
                <div class="skill-bar-head"><span>${esc(s.skill)}</span><span>${s.count} job(s)</span></div>
                <div class="skill-bar-track"><div class="skill-bar-fill" style="width:${Math.round((s.count / maxCount) * 100)}%"></div></div>
              </div>
            `
            )
            .join('')
        : '<div class="muted">No open job skill data yet.</div>';

      $('adminCompaniesList').innerHTML = companiesRes.data.companies
        .map(
          (c) => `
          <div class="list-item">
            <div>
              <strong>${esc(c.name)}</strong>
              <div class="muted">${esc(c.industry)} • ${esc(c.location)}</div>
            </div>
            <div class="row-actions">
              <button class="btn btn-ghost btn-sm" data-view-company="${c._id}">View</button>
              <button class="btn ${c.isVerified ? 'btn-ghost' : 'btn-success'} btn-sm" data-verify-company="${c._id}" data-next-verify="${!c.isVerified}">
              ${c.isVerified ? 'Unverify' : 'Verify Company'}
              </button>
            </div>
          </div>
        `
        )
        .join('');

      renderAdminUsersTable();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const loadAdminJobs = async () => {
    const list = $('adminJobsList');
    if (!list) return;
    list.innerHTML = '<div class="empty-state">Loading job postings…</div>';
    try {
      const status = $('adminJobStatusFilter')?.value || 'all';
      const keyword = $('adminJobSearch')?.value.trim() || '';
      const params = new URLSearchParams({ limit: '50', status, sort: 'newest' });
      if (keyword) params.set('keyword', keyword);
      const res = await api(`/admin/jobs?${params.toString()}`);
      const jobs = res.data.jobs || [];
      if (!jobs.length) {
        list.innerHTML = '<div class="empty-state">No job postings match these filters.</div>';
        return;
      }
      list.innerHTML = jobs.map((job) => `
        <div class="list-item admin-job-item">
          <div>
            <strong>${esc(job.title)}</strong>
            <div class="muted">${esc(job.company?.name || 'Company')} • ${esc(job.location || 'Location not specified')}</div>
            <div class="muted">${esc(job.type || '')} • ${esc(job.workMode || '')} • ${formatRelativeDays(job.createdAt)}</div>
          </div>
          <div class="row-actions">
            <span class="pill">${esc(job.status)}</span>
            <button type="button" class="btn btn-ghost btn-sm" data-open-job="${job._id}">View</button>
          </div>
        </div>
      `).join('');
    } catch (err) {
      list.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
    }
  };

  // ---------- AUTH HANDLER ----------
  const handleAuthSuccess = async (token) => {
    state.token = token;
    localStorage.setItem('jp_token', token);
    await loadCurrentUser();
    showWelcomeMascot();

    if (state.user?.role === 'employer') switchView('emp-jobs');
    else if (state.user?.role === 'admin') switchView('admin');
    else switchView('jobs');
  };

  // ---------- EVENT LISTENERS ----------
  const bindEvents = () => {
    $('brandHome').addEventListener('click', () => {
      state.companyFilterId = '';
      if (!state.user) return switchView('auth');
      if (state.user.role === 'employer') return switchView('emp-jobs');
      if (state.user.role === 'admin') return switchView('admin');
      switchView('jobs');
    });

    $('navTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-tab');
      if (btn) {
        state.companyFilterId = '';
        switchView(btn.dataset.view);
      }
    });

    // Top navbar Job Alerts bell shortcut
    $('navAlertsBtn').addEventListener('click', () => {
      switchView('seeker');
      activateSubtab('view-seeker', 'seeker-alerts');
    });

    // Account / Employer Personal Profile Modal triggers (Photo & Nickname)
    $('btnOpenAccountProfile').addEventListener('click', openAccountProfileModal);
    const empPersonalBtn = $('btnOpenEmpPersonalProfile');
    if (empPersonalBtn) empPersonalBtn.addEventListener('click', openAccountProfileModal);

    // Avatar photo upload
    $('avatarUploadForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = $('avatarFileInput').files[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('avatar', file);
      try {
        const res = await api('/auth/me/avatar', { method: 'POST', body: fd });
        state.user = res.data.user;
        updateAuthUI();
        renderAccountProfilePreview();
        $('avatarUploadForm').reset();
        showToast('Profile photo updated!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Save Nickname / Full Name / Role Title
    $('accountProfileForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/auth/me', {
          method: 'PATCH',
          body: JSON.stringify({
            nickname: $('accNickname').value.trim(),
            name: $('accFullName').value.trim(),
            jobTitle: $('accJobTitle').value.trim(),
          }),
        });
        state.user = res.data.user;
        updateAuthUI();
        renderAccountProfilePreview();
        closeModal('accountProfileModal');
        showToast('Profile settings saved!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Sub-tabs delegation
    document.querySelectorAll('.sub-tabs').forEach((group) => {
      group.addEventListener('click', (e) => {
        const btn = e.target.closest('.sub-tab');
        if (!btn || !btn.dataset.subtab) return;
        const section = group.closest('.view-section');
        activateSubtab(section.id, btn.dataset.subtab);
      });
    });

    // Auth page triggers
    $('btnNavSignIn').addEventListener('click', () => focusAuthCard('login'));
    $('btnNavRegister').addEventListener('click', () => focusAuthCard('register'));
    $('switchLogin').addEventListener('click', () => setAuthMode('login'));
    $('switchRegister').addEventListener('click', () => setAuthMode('register'));

    // Quick Filter Chips on Browse Jobs
    $('quickFilterChips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-quick-chip]');
      if (!chip) return;

      $('quickFilterChips')
        .querySelectorAll('.chip')
        .forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');

      $('jobFilterForm').reset();
      state.companyFilterId = '';

      const mode = chip.dataset.quickChip;
      if (mode === 'remote') $('filterWorkMode').value = 'remote';
      if (mode === 'full-time') $('filterType').value = 'full-time';
      if (mode === 'internship') $('filterType').value = 'internship';
      if (mode === 'contract') $('filterType').value = 'contract';
      if (mode === 'high-salary') $('filterMinSalary').value = '80000';

      loadJobs(1);
    });

    // Seeker Application Stage Filter Pills
    $('seekerAppFilters').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-app-filter]');
      if (!chip) return;
      state.seekerAppFilter = chip.dataset.appFilter;
      $('seekerAppFilters')
        .querySelectorAll('.chip')
        .forEach((c) => c.classList.toggle('active', c === chip));
      renderMyApplicationsList();
    });

    $('btnRefreshAlerts').addEventListener('click', async () => {
      await syncSeekerContext();
      renderSeekerProfileHighlight();
      renderMatchedJobAlerts();
      showToast('Job alerts refreshed against your credentials!', 'success');
    });

    // Employer Talent Search Form
    $('talentSearchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      loadTalentCandidates();
    });

    $('btnResetTalent').addEventListener('click', () => {
      $('talentSearchForm').reset();
      loadTalentCandidates();
    });

    // Admin Users Search & Role Filter
    $('adminUserSearch').addEventListener('input', renderAdminUsersTable);
    $('adminUserRoleFilter').addEventListener('change', renderAdminUsersTable);
    $('adminJobSearch').addEventListener('input', loadAdminJobs);
    $('adminJobStatusFilter').addEventListener('change', loadAdminJobs);

    $('btnLogout').addEventListener('click', () => {
      state.token = '';
      state.user = null;
      state.seekerProfile = null;
      state.companyProfile = null;
      state.companyFilterId = '';
      state.selectedJobId = null;
      state.savedJobIds = new Set();
      state.appliedJobIds = new Map();
      state.matchedAlertsCache = [];
      localStorage.removeItem('jp_token');
      updateAuthUI();
      setAuthMode('login');
      switchView('auth');
      showToast('Signed out. Sign back in anytime to explore roles.');
    });

    // Password toggle & Modal backdrop close
    document.addEventListener('click', (e) => {
      const pwBtn = e.target.closest('[data-toggle-pw]');
      if (pwBtn) {
        const input = $(pwBtn.dataset.togglePw);
        if (input) {
          const showing = input.type === 'text';
          input.type = showing ? 'password' : 'text';
          pwBtn.textContent = showing ? 'Show' : 'Hide';
        }
        return;
      }

      const closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) closeModal(closeBtn.dataset.closeModal);
      if (e.target.classList.contains('modal-backdrop')) {
        e.target.classList.add('hidden');
      }
    });

    // Demo login quick buttons
    document.querySelectorAll('[data-demo-email]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await api('/auth/login', {
            method: 'POST',
            body: JSON.stringify({
              email: btn.dataset.demoEmail,
              password: btn.dataset.demoPass,
            }),
          });
          await handleAuthSuccess(res.data.token);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Login form
    $('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: $('loginEmail').value.trim(),
            password: $('loginPassword').value,
          }),
        });
        await handleAuthSuccess(res.data.token);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Register form
    document.querySelectorAll('input[name="accountRole"]').forEach((input) => {
      input.addEventListener('change', () => {
        $('regRole').value = input.value;
        document.querySelectorAll('.role-choice-card').forEach((card) => {
          const selected = card.contains(input) && input.checked;
          card.classList.toggle('selected', selected);
        });
      });
    });

    $('registerForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            name: $('regName').value.trim(),
            email: $('regEmail').value.trim(),
            password: $('regPassword').value,
            role: $('regRole').value,
          }),
        });
        await handleAuthSuccess(res.data.token);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Contact form
    $('contactForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const sender = $('contactName').value.trim();
      const feedback = $('contactFeedback');
      feedback.textContent = `Salamat, ${sender}! Your message has been received by JobHunters PH support. We'll respond within 1 business day.`;
      feedback.classList.remove('hidden');
      showToast('Message sent to JobHunters PH support!', 'success');
      $('contactForm').reset();
    });

    // Job search form
    $('jobFilterForm').addEventListener('submit', (e) => {
      e.preventDefault();
      loadJobs(1);
    });

    $('btnResetFilters').addEventListener('click', () => {
      $('jobFilterForm').reset();
      state.companyFilterId = '';
      $('quickFilterChips')
        .querySelectorAll('.chip')
        .forEach((c) => c.classList.toggle('active', c.dataset.quickChip === 'all'));
      loadJobs(1);
    });

    // Seeker profile highlights save
    $('seekerProfileForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const skills = $('profSkills')
          .value.split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const payload = {
          headline: $('profHeadline').value.trim(),
          bio: $('profBio').value.trim(),
          location: $('profLocation').value.trim(),
          experienceYears: Number($('profExpYears').value || 0),
          skills,
          resumeUrl: $('profResumeUrl').value.trim(),
          portfolioUrl: $('profPortfolio').value.trim(),
          linkedinUrl: $('profLinkedin').value.trim(),
          isOpenToWork: $('profOpenToWork').checked,
        };
        if ($('profExpectedSalary').value !== '') {
          payload.expectedSalary = Number($('profExpectedSalary').value);
        }

        await api('/profiles/me', {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast('Profile highlights saved & job alerts updated!', 'success');
        await loadSeekerDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Resume file upload
    $('resumeUploadForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = $('resumeFileInput').files[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('resume', file);
      try {
        await api('/profiles/me/resume', { method: 'POST', body: fd });
        showToast('Resume material uploaded successfully!', 'success');
        $('resumeUploadForm').reset();
        await loadSeekerDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Company profile save
    $('companyProfileForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/companies/me', {
          method: 'PUT',
          body: JSON.stringify({
            name: $('compName').value.trim(),
            industry: $('compIndustry').value.trim(),
            location: $('compLocation').value.trim(),
            size: $('compSize').value,
            website: $('compWebsite').value.trim(),
            contactEmail: $('compEmail').value.trim(),
            description: $('compDescription').value.trim(),
          }),
        });
        showToast('Company profile saved!', 'success');
        loadMyCompanyForm();
        loadCompanies();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Create Job form (PHP currency)
    $('createJobForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const skills = $('jobSkills')
          .value.split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const requirements = $('jobRequirements')
          .value.split('\n')
          .map((r) => r.trim())
          .filter(Boolean);

        const payload = {
          title: $('jobTitle').value.trim(),
          location: $('jobLocation').value.trim(),
          type: $('jobType').value,
          workMode: $('jobWorkMode').value,
          experienceLevel: $('jobExpLevel').value,
          salary: {
            min: Number($('jobSalaryMin').value),
            max: Number($('jobSalaryMax').value),
            currency: 'PHP',
          },
          skills,
          description: $('jobDescription').value.trim(),
          requirements,
        };
        if ($('jobDeadline').value) {
          payload.applicationDeadline = new Date($('jobDeadline').value).toISOString();
        }

        await api('/jobs', { method: 'POST', body: JSON.stringify(payload) });
        showToast('Job posting published in PHP (₱)!', 'success');
        $('createJobForm').reset();
        switchView('emp-jobs');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Edit Job form (PATCH /api/jobs/:id)
    $('editJobForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const jobId = $('editJobId').value;
      try {
        const skills = $('editJobSkills')
          .value.split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        await api(`/jobs/${jobId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: $('editJobTitle').value.trim(),
            location: $('editJobLocation').value.trim(),
            type: $('editJobType').value,
            workMode: $('editJobWorkMode').value,
            status: $('editJobStatus').value,
            salary: {
              min: Number($('editJobSalaryMin').value),
              max: Number($('editJobSalaryMax').value),
              currency: 'PHP',
            },
            skills,
            description: $('editJobDescription').value.trim(),
          }),
        });
        showToast('Job posting updated!', 'success');
        closeModal('editJobModal');
        loadEmployerJobs();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Dynamic button delegation across views & modals
    document.addEventListener('click', async (e) => {
      const viewCvBtn = e.target.closest('[data-view-cv]');
      if (viewCvBtn) {
        closeModal('portfolioViewerModal');
        openCvViewer(viewCvBtn.dataset.viewCv);
        return;
      }

      const viewPortfolioBtn = e.target.closest('[data-view-portfolio]');
      if (viewPortfolioBtn) {
        closeModal('cvViewerModal');
        openPortfolioViewer(viewPortfolioBtn.dataset.viewPortfolio);
        return;
      }

      const toggleSaveBtn = e.target.closest('[data-toggle-save-job]');
      if (toggleSaveBtn) {
        e.stopPropagation();
        const jobId = toggleSaveBtn.dataset.toggleSaveJob;
        try {
          if (state.savedJobIds.has(jobId)) {
            await api(`/saved-jobs/${jobId}`, { method: 'DELETE' });
            showToast('Removed from saved jobs.');
          } else {
            await api(`/saved-jobs/${jobId}`, { method: 'POST' });
            showToast('Job bookmarked to Saved Jobs!', 'success');
          }
          await syncSeekerContext();
          if (state.currentView === 'jobs') await loadJobs(state.jobsPage);
          if (state.currentView === 'seeker') {
            renderSeekerProfileHighlight();
            await loadSavedJobs();
          }
        } catch (err) {
          showToast(err.message, 'error');
        }
        return;
      }

      const selectJobCard = e.target.closest('[data-select-job]');
      if (selectJobCard) {
        selectJobInSplitPane(selectJobCard.dataset.selectJob);
        return;
      }

      const modalStageChip = e.target.closest('[data-modal-stage]');
      if (modalStageChip) {
        state.applicantsStageFilter = modalStageChip.dataset.modalStage;
        renderApplicantsModalBody();
        return;
      }

      const gotoBtn = e.target.closest('[data-goto-view]');
      if (gotoBtn) {
        if (gotoBtn.dataset.gotoView === 'auth') setAuthMode('login');
        switchView(gotoBtn.dataset.gotoView);
        return;
      }

      const openJobBtn = e.target.closest('[data-open-job]');
      if (openJobBtn) return openJobDetailModal(openJobBtn.dataset.openJob);

      const filterCompBtn = e.target.closest('[data-filter-company]');
      if (filterCompBtn) {
        state.companyFilterId = filterCompBtn.dataset.filterCompany;
        switchView('jobs');
        return;
      }

      const withdrawBtn = e.target.closest('[data-withdraw-app]');
      if (withdrawBtn) {
        try {
          await api(`/applications/${withdrawBtn.dataset.withdrawApp}/withdraw`, {
            method: 'PATCH',
            body: JSON.stringify({ note: 'Withdrawn via JobHunters portal' }),
          });
          showToast('Application withdrawn.', 'success');
          await syncSeekerContext();
          renderSeekerProfileHighlight();
          renderMyApplicationsList();
        } catch (err) {
          showToast(err.message, 'error');
        }
        return;
      }

      const unsaveBtn = e.target.closest('[data-unsave-job]');
      if (unsaveBtn) {
        try {
          await api(`/saved-jobs/${unsaveBtn.dataset.unsaveJob}`, { method: 'DELETE' });
          showToast('Removed from saved jobs.');
          await syncSeekerContext();
          renderSeekerProfileHighlight();
          loadSavedJobs();
        } catch (err) {
          showToast(err.message, 'error');
        }
        return;
      }

      const viewAppsBtn = e.target.closest('[data-view-applicants]');
      if (viewAppsBtn) return openApplicantsModal(viewAppsBtn.dataset.viewApplicants);

      const editJobBtn = e.target.closest('[data-edit-job]');
      if (editJobBtn) return openEditJobModal(editJobBtn.dataset.editJob);

      const toggleJobBtn = e.target.closest('[data-toggle-job-status]');
      if (toggleJobBtn) {
        try {
          await api(`/jobs/${toggleJobBtn.dataset.toggleJobStatus}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: toggleJobBtn.dataset.nextStatus }),
          });
          showToast(`Job status updated to ${toggleJobBtn.dataset.nextStatus}.`, 'success');
          loadEmployerJobs();
        } catch (err) {
          showToast(err.message, 'error');
        }
        return;
      }

      const deleteJobBtn = e.target.closest('[data-delete-job]');
      if (deleteJobBtn) {
        try {
          await api(`/jobs/${deleteJobBtn.dataset.deleteJob}`, { method: 'DELETE' });
          showToast('Job posting deleted.', 'success');
          loadEmployerJobs();
        } catch (err) {
          showToast(err.message, 'error');
        }
        return;
      }

      const verifyBtn = e.target.closest('[data-verify-company]');
      if (verifyBtn) {
        try {
          const isVerified = verifyBtn.dataset.nextVerify === 'true';
          await api(`/admin/companies/${verifyBtn.dataset.verifyCompany}/verify`, {
            method: 'PATCH',
            body: JSON.stringify({ isVerified }),
          });
          showToast(`Company ${isVerified ? 'verified' : 'unverified'}.`, 'success');
          loadAdminDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
        return;
      }

      const viewCompanyBtn = e.target.closest('[data-view-company]');
      if (viewCompanyBtn) {
        try {
          const res = await api(`/companies/${viewCompanyBtn.dataset.viewCompany}`);
          const { company, openJobs = [] } = res.data;
          $('adminCompModalTitle').textContent = company.name;
          $('adminCompModalSub').textContent = `${company.industry} • ${company.location}`;
          $('adminCompModalBody').innerHTML = `
            <div class="detail-grid">
              <div><strong>Verification</strong><p>${company.isVerified ? 'Verified' : 'Pending verification'}</p></div>
              <div><strong>Company size</strong><p>${esc(company.size || 'Not provided')}</p></div>
              <div><strong>Founded</strong><p>${esc(company.foundedYear || 'Not provided')}</p></div>
              <div><strong>Website</strong><p>${company.website ? `<a href="${esc(company.website)}" target="_blank" rel="noopener">${esc(company.website)}</a>` : 'Not provided'}</p></div>
              <div><strong>Contact</strong><p>${esc(company.contactEmail || 'Not provided')}</p></div>
            </div>
            <h4>Description</h4><p>${esc(company.description || 'No description provided.')}</p>
            <h4>Open jobs (${openJobs.length})</h4>
            ${openJobs.length ? `<ul>${openJobs.map((job) => `<li>${esc(job.title)} — ${esc(job.location)}</li>`).join('')}</ul>` : '<p class="muted">No open jobs.</p>'}
          `;
          openModal('adminCompanyModal');
        } catch (err) {
          showToast(err.message, 'error');
        }
        return;
      }

      const toggleUserBtn = e.target.closest('[data-toggle-user]');
      if (toggleUserBtn) {
        try {
          const isActive = toggleUserBtn.dataset.nextActive === 'true';
          await api(`/admin/users/${toggleUserBtn.dataset.toggleUser}`, {
            method: 'PATCH',
            body: JSON.stringify({ isActive }),
          });
          showToast(`User account ${isActive ? 'activated' : 'deactivated'}.`, 'success');
          loadAdminDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });

    // Delegate ATS status update forms inside Applicants modal
    document.addEventListener('submit', async (e) => {
      const statusForm = e.target.closest('[data-update-status-form]');
      if (!statusForm) return;
      e.preventDefault();
      const appId = statusForm.dataset.updateStatusForm;
      const status = statusForm.querySelector('[name="status"]').value;
      const note = statusForm.querySelector('[name="note"]').value.trim();
      const employerNotes = statusForm.querySelector('[name="employerNotes"]').value.trim();
      const interviewDateVal = statusForm.querySelector('[name="interviewDate"]').value;

      const body = { status, note, employerNotes };
      if (interviewDateVal) {
        body.interviewDate = new Date(interviewDateVal).toISOString();
      }

      try {
        await api(`/applications/${appId}/status`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        showToast(`Candidate moved to ${status}!`, 'success');
        await loadEmployerJobs();
        if (state.activeApplicantsJobId) {
          openApplicantsModal(state.activeApplicantsJobId);
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  };

  // Init
  const init = async () => {
    bindEvents();
    await loadCurrentUser();
    if (state.user) showWelcomeMascot();
    await loadCompanies();
    if (!state.user) switchView('auth');
    else if (state.user.role === 'employer') switchView('emp-jobs');
    else if (state.user.role === 'admin') switchView('admin');
    else switchView('jobs');
  };

  init();
})();
