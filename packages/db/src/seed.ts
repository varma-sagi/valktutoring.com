import crypto from 'node:crypto';
import { DEFAULT_MARGIN_ASSUMPTIONS, DEFAULT_PLATFORM_POLICIES } from '@tutoring/shared';
import { createDbClient, runMigrations, type DbClient } from './client.js';
import { hashPassword } from './crypto.js';

export const DEMO_USERS = {
  admin: {
    id: '10000000-0000-4000-8000-000000000001',
    email: 'admin@lumina.test',
    password: 'Password123!',
    fullName: 'Avery Patel (Admin)',
    role: 'ADMIN',
    ianaTimeZone: 'America/Toronto',
    mfaSecret: 'JBSWY3DPEHPK3PXP',
  },
  ops: {
    id: '10000000-0000-4000-8000-000000000002',
    email: 'ops@lumina.test',
    password: 'Password123!',
    fullName: 'Jordan Chen (Operations)',
    role: 'OPS',
    ianaTimeZone: 'America/Toronto',
    mfaSecret: 'JBSWY3DPEHPK3PXQ',
  },
  interviewer: {
    id: '10000000-0000-4000-8000-000000000003',
    email: 'interviewer@lumina.test',
    password: 'Password123!',
    fullName: 'Dr. Priya Nair (Interviewer)',
    role: 'INTERVIEWER',
    ianaTimeZone: 'Asia/Kolkata',
    mfaSecret: 'JBSWY3DPEHPK3PXR',
  },
  legal: {
    id: '10000000-0000-4000-8000-000000000004',
    email: 'legal@lumina.test',
    password: 'Password123!',
    fullName: 'Elena Vance (Legal)',
    role: 'LEGAL',
    ianaTimeZone: 'America/Toronto',
    mfaSecret: 'JBSWY3DPEHPK3PXS',
  },
  finance: {
    id: '10000000-0000-4000-8000-000000000005',
    email: 'finance@lumina.test',
    password: 'Password123!',
    fullName: 'Marcus Reid (Finance)',
    role: 'FINANCE',
    ianaTimeZone: 'America/Toronto',
    mfaSecret: 'JBSWY3DPEHPK3PXT',
  },
  recruiter: {
    id: '10000000-0000-4000-8000-000000000006',
    email: 'recruiter@lumina.test',
    password: 'Password123!',
    fullName: 'Nadia Okafor (Recruiter)',
    role: 'RECRUITER',
    ianaTimeZone: 'America/Toronto',
    mfaSecret: 'JBSWY3DPEHPK3PXU',
  },
  assessor: {
    id: '10000000-0000-4000-8000-000000000007',
    email: 'assessor@lumina.test',
    password: 'Password123!',
    fullName: 'Dr. Kenji Sato (Assessor)',
    role: 'ASSESSOR',
    ianaTimeZone: 'Asia/Kolkata',
    mfaSecret: 'JBSWY3DPEHPK3PXV',
  },
  selectionApprover: {
    id: '10000000-0000-4000-8000-000000000008',
    email: 'approver@lumina.test',
    password: 'Password123!',
    fullName: 'Claire Moreau (Selection Approver)',
    role: 'SELECTION_APPROVER',
    ianaTimeZone: 'America/Toronto',
    mfaSecret: 'JBSWY3DPEHPK3PXW',
  },
  trainingCoordinator: {
    id: '10000000-0000-4000-8000-000000000009',
    email: 'trainer@lumina.test',
    password: 'Password123!',
    fullName: 'Rohan Mehta (Training Coordinator)',
    role: 'TRAINING_COORDINATOR',
    ianaTimeZone: 'Asia/Kolkata',
    mfaSecret: 'JBSWY3DPEHPK3PXX',
  },
  onboardingStaff: {
    id: '10000000-0000-4000-8000-000000000010',
    email: 'onboarding@lumina.test',
    password: 'Password123!',
    fullName: 'Hannah Brooks (Onboarding)',
    role: 'ONBOARDING_STAFF',
    ianaTimeZone: 'America/Toronto',
    mfaSecret: 'JBSWY3DPEHPK3PXY',
  },
  teacherActive: {
    id: '20000000-0000-4000-8000-000000000001',
    email: 'teacher.maya@lumina.test',
    password: 'Password123!',
    fullName: 'Dr. Maya Krishnan',
    role: 'TEACHER',
    ianaTimeZone: 'Asia/Kolkata',
    mfaSecret: null,
  },
  teacherActive2: {
    id: '20000000-0000-4000-8000-000000000002',
    email: 'teacher.liam@lumina.test',
    password: 'Password123!',
    fullName: 'Liam O’Connor',
    role: 'TEACHER',
    ianaTimeZone: 'America/Toronto',
    mfaSecret: null,
  },
  student: {
    id: '30000000-0000-4000-8000-000000000001',
    email: 'student.arjun@lumina.test',
    password: 'Password123!',
    fullName: 'Arjun Sharma',
    role: 'STUDENT',
    ianaTimeZone: 'America/Toronto',
    mfaSecret: null,
  },
  guardian: {
    id: '30000000-0000-4000-8000-000000000002',
    email: 'guardian.meera@lumina.test',
    password: 'Password123!',
    fullName: 'Meera Sharma (Guardian)',
    role: 'GUARDIAN',
    ianaTimeZone: 'America/Toronto',
    mfaSecret: null,
  },
  otherStudent: {
    id: '30000000-0000-4000-8000-000000000003',
    email: 'student.chloe@lumina.test',
    password: 'Password123!',
    fullName: 'Chloe Tremblay',
    role: 'STUDENT',
    ianaTimeZone: 'America/Toronto',
    mfaSecret: null,
  },
} as const;

export const DEMO_PACKAGES = {
  starter5h: {
    id: '40000000-0000-4000-8000-000000000001',
    name: 'Starter 5 Hours',
    description: '5 hours (300 minutes) of private 1-on-1 live tutoring with full recordings & transcripts.',
    minutesGranted: 300,
    priceMinor: 35000, // $350.00 ($70/hr)
    currency: 'USD',
    expiryDays: 180,
    appleProductId: 'com.lumina.tutoring.pkg5h',
    googleProductId: 'lumina_pkg_5h',
  },
  growth10h: {
    id: '40000000-0000-4000-8000-000000000002',
    name: 'Growth 10 Hours',
    description: '10 hours (600 minutes) of private 1-on-1 live tutoring. Best for semester progress.',
    minutesGranted: 600,
    priceMinor: 65000, // $650.00 ($65/hr)
    currency: 'USD',
    expiryDays: 365,
    appleProductId: 'com.lumina.tutoring.pkg10h',
    googleProductId: 'lumina_pkg_10h',
  },
  intensive20h: {
    id: '40000000-0000-4000-8000-000000000003',
    name: 'Exam Mastery 20 Hours',
    description: '20 hours (1200 minutes) of private 1-on-1 coaching with offline mobile replay.',
    minutesGranted: 1200,
    priceMinor: 120000, // $1200.00 ($60/hr)
    currency: 'USD',
    expiryDays: 365,
    appleProductId: 'com.lumina.tutoring.pkg20h',
    googleProductId: 'lumina_pkg_20h',
  },
} as const;

export const DEMO_COMPLETED_BOOKING_ID = '50000000-0000-4000-8000-000000000001';

export async function seedDatabase(db: DbClient): Promise<void> {
  await runMigrations(db);

  // 1. Policies
  await db.query(
    `INSERT INTO platform_policies (id, policies_json, margin_assumptions_json)
     VALUES (1, $1::jsonb, $2::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [JSON.stringify(DEFAULT_PLATFORM_POLICIES), JSON.stringify(DEFAULT_MARGIN_ASSUMPTIONS)]
  );

  // 2. Catalog
  const catalogEntries: Array<[string, string]> = [
    ['SUBJECT', 'Mathematics'],
    ['SUBJECT', 'Physics'],
    ['SUBJECT', 'Chemistry'],
    ['SUBJECT', 'Computer Science'],
    ['SUBJECT', 'English Literature'],
    ['GRADE', 'Grade 9-10'],
    ['GRADE', 'Grade 11-12'],
    ['GRADE', 'University / AP'],
    ['CURRICULUM', 'IB Diploma'],
    ['CURRICULUM', 'AP (College Board)'],
    ['CURRICULUM', 'Ontario OSSD'],
    ['CURRICULUM', 'CBSE'],
    ['LANGUAGE', 'English'],
    ['LANGUAGE', 'Hindi'],
    ['LANGUAGE', 'French'],
  ];
  for (const [category, name] of catalogEntries) {
    await db.query(
      `INSERT INTO catalog_items (id, category, name)
       VALUES ($1, $2, $3)
       ON CONFLICT (category, name) DO NOTHING`,
      [crypto.randomUUID(), category, name]
    );
  }

  // 3. Users
  for (const u of Object.values(DEMO_USERS)) {
    const pwHash = hashPassword(u.password);
    await db.query(
      `INSERT INTO users (id, email, password_hash, full_name, role, iana_time_zone, mfa_enabled, mfa_secret, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
       ON CONFLICT (email) DO NOTHING`,
      [
        u.id,
        u.email,
        pwHash,
        u.fullName,
        u.role,
        u.ianaTimeZone,
        Boolean(u.mfaSecret),
        u.mfaSecret,
      ]
    );
  }

  // 4. Guardian link (Meera -> Arjun)
  await db.query(
    `INSERT INTO guardian_links (id, guardian_user_id, learner_user_id, relationship, can_purchase, can_book, can_approve_recording)
     VALUES ($1, $2, $3, 'PARENT', TRUE, TRUE, TRUE)
     ON CONFLICT (guardian_user_id, learner_user_id) DO NOTHING`,
    [
      '60000000-0000-4000-8000-000000000001',
      DEMO_USERS.guardian.id,
      DEMO_USERS.student.id,
    ]
  );

  // 5. Learner profile for Arjun
  await db.query(
    `INSERT INTO learner_profiles (user_id, age, grade_level, subjects_json, curriculum, skill_level, goals, preferred_schedule, preferred_language, learning_preferences)
     VALUES ($1, 16, 'Grade 11-12', '["Mathematics","Physics"]'::jsonb, 'IB Diploma', 'Intermediate', 'Score 7 in IB Math AA HL and Physics HL', 'Weekday evenings EST / Saturday mornings', 'English', 'Visual explanations with worked whiteboard problems')
     ON CONFLICT (user_id) DO NOTHING`,
    [DEMO_USERS.student.id]
  );

  // 6. Active Teacher Profiles (Published)
  await db.query(
    `INSERT INTO teacher_profiles (
       user_id, headline, bio, approved_qualifications, subjects_json, grade_levels_json,
       curricula_json, languages_json, teaching_approach, iana_time_zone,
       hourly_compensation_minor, currency, default_duration_minutes, lead_time_minutes, buffer_minutes,
       is_published, is_suspended
     ) VALUES (
       $1,
       'PhD Physicist & IB/AP Calculus Specialist',
       '12 years mentoring high-school and university learners across North America and India.',
       'PhD in Applied Physics (IIT Madras), Certified IB Examiner',
       '["Mathematics","Physics"]'::jsonb,
       '["Grade 11-12","University / AP"]'::jsonb,
       '["IB Diploma","AP (College Board)","CBSE"]'::jsonb,
       '["English","Hindi"]'::jsonb,
       'First-principles derivation combined with interactive problem solving on the shared whiteboard.',
       'Asia/Kolkata',
       3500, 'USD', 60, 60, 15, TRUE, FALSE
     ) ON CONFLICT (user_id) DO NOTHING`,
    [DEMO_USERS.teacherActive.id]
  );

  await db.query(
    `INSERT INTO teacher_profiles (
       user_id, headline, bio, approved_qualifications, subjects_json, grade_levels_json,
       curricula_json, languages_json, teaching_approach, iana_time_zone,
       hourly_compensation_minor, currency, default_duration_minutes, lead_time_minutes, buffer_minutes,
       is_published, is_suspended
     ) VALUES (
       $1,
       'Computer Science & Ontario OSSD Math Coach',
       'Former software engineer helping students master algorithms, Python, and calculus.',
       'M.Sc. Computer Science (University of Toronto), OCT Certified',
       '["Computer Science","Mathematics"]'::jsonb,
       '["Grade 9-10","Grade 11-12"]'::jsonb,
       '["Ontario OSSD","AP (College Board)"]'::jsonb,
       '["English","French"]'::jsonb,
       'Project-based coaching and live code/diagram walkthroughs.',
       'America/Toronto',
       3800, 'USD', 60, 60, 15, TRUE, FALSE
     ) ON CONFLICT (user_id) DO NOTHING`,
    [DEMO_USERS.teacherActive2.id]
  );

  // 7. Weekly Recurring Availability Rules (Mon-Sat for both active teachers)
  const ruleSeed: Array<[string, string, number, string, string, string]> = [
    ['70000000-0000-4000-8000-000000000001', DEMO_USERS.teacherActive.id, 1, '18:00', '22:00', 'Asia/Kolkata'],
    ['70000000-0000-4000-8000-000000000002', DEMO_USERS.teacherActive.id, 3, '18:00', '22:00', 'Asia/Kolkata'],
    ['70000000-0000-4000-8000-000000000003', DEMO_USERS.teacherActive.id, 6, '15:00', '21:00', 'Asia/Kolkata'],
    ['70000000-0000-4000-8000-000000000004', DEMO_USERS.teacherActive2.id, 2, '16:00', '20:00', 'America/Toronto'],
    ['70000000-0000-4000-8000-000000000005', DEMO_USERS.teacherActive2.id, 4, '16:00', '20:00', 'America/Toronto'],
    ['70000000-0000-4000-8000-000000000006', DEMO_USERS.teacherActive2.id, 6, '10:00', '15:00', 'America/Toronto'],
  ];
  for (const [id, teacherId, dow, startLocal, endLocal, tz] of ruleSeed) {
    await db.query(
      `INSERT INTO teacher_availability_rules (id, teacher_user_id, day_of_week, start_local_time, end_local_time, iana_time_zone, slot_duration_minutes, buffer_minutes)
       VALUES ($1, $2, $3, $4, $5, $6, 60, 15)
       ON CONFLICT (id) DO NOTHING`,
      [id, teacherId, dow, startLocal, endLocal, tz]
    );
  }

  // 8. Tutoring Packages
  for (const pkg of Object.values(DEMO_PACKAGES)) {
    await db.query(
      `INSERT INTO tutoring_packages (id, name, description, minutes_granted, price_minor, currency, expiry_days, is_active, apple_product_id, google_product_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, $8, $9)
       ON CONFLICT (id) DO NOTHING`,
      [
        pkg.id,
        pkg.name,
        pkg.description,
        pkg.minutesGranted,
        pkg.priceMinor,
        pkg.currency,
        pkg.expiryDays,
        pkg.appleProductId,
        pkg.googleProductId,
      ]
    );
  }

  // 9. Seed 5 hours (300 minutes) for Arjun so demo works immediately
  await db.query(
    `INSERT INTO hours_ledger (id, learner_user_id, entry_type, minutes_delta, reason, actor_user_id, idempotency_key)
     VALUES ($1, $2, 'PURCHASE', 300, 'Seed Starter 5 Hours package', $3, 'seed-arjun-5h')
     ON CONFLICT (idempotency_key) DO NOTHING`,
    ['80000000-0000-4000-8000-000000000001', DEMO_USERS.student.id, DEMO_USERS.guardian.id]
  );

  // 10. Seed a completed session with playable mock recording, timestamped transcript, whiteboard snapshot, Q&A & sample personal note
  const pastStart = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const pastEnd = new Date(Date.now() - 47 * 3600 * 1000).toISOString();
  await db.query(
    `INSERT INTO bookings (id, learner_user_id, booked_by_user_id, teacher_user_id, subject, starts_at_utc, ends_at_utc, duration_minutes, status)
     VALUES ($1, $2, $3, $4, 'Physics', $5, $6, 60, 'COMPLETED')
     ON CONFLICT (id) DO NOTHING`,
    [
      DEMO_COMPLETED_BOOKING_ID,
      DEMO_USERS.student.id,
      DEMO_USERS.guardian.id,
      DEMO_USERS.teacherActive.id,
      pastStart,
      pastEnd,
    ]
  );

  await db.query(
    `INSERT INTO classroom_sessions (
       booking_id, room_provider, room_id, recording_consent_learner, recording_consent_guardian,
       recording_consent_teacher, recording_status, recording_storage_key, recording_duration_sec, transcript_status
     ) VALUES (
       $1, 'MOCK_VIDEO', 'room-demo-physics-01', TRUE, TRUE, TRUE, 'READY',
       'recordings/demo-physics-kinematics.mp4', 3540, 'READY'
     ) ON CONFLICT (booking_id) DO NOTHING`,
    [DEMO_COMPLETED_BOOKING_ID]
  );

  const segments: Array<[string, number, number, number, string, string]> = [
    ['90000000-0000-4000-8000-000000000001', 0, 0, 45, 'Dr. Maya Krishnan', 'Welcome Arjun! Today we will derive the kinematic equations and solve IB Physics HL projectile problems.'],
    ['90000000-0000-4000-8000-000000000002', 1, 46, 120, 'Arjun Sharma', 'Thanks Dr. Krishnan! I got stuck on decomposing initial velocity into horizontal and vertical components.'],
    ['90000000-0000-4000-8000-000000000003', 2, 121, 240, 'Dr. Maya Krishnan', 'Great question. Look at the whiteboard: v_x = v_0 cos(theta) stays constant when air resistance is negligible, while v_y = v_0 sin(theta) - g*t.'],
    ['90000000-0000-4000-8000-000000000004', 3, 241, 360, 'Arjun Sharma', 'That makes total sense! So time of flight depends only on the vertical component and gravitational acceleration g.'],
  ];
  for (const [id, seq, s, e, speaker, text] of segments) {
    await db.query(
      `INSERT INTO transcript_segments (id, booking_id, seq_index, start_sec, end_sec, speaker_label, text)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [id, DEMO_COMPLETED_BOOKING_ID, seq, s, e, speaker, text]
    );
  }

  await db.query(
    `INSERT INTO whiteboard_snapshots (id, booking_id, version, strokes_json, saved_by_user_id)
     VALUES ($1, $2, 1, $3::jsonb, $4)
     ON CONFLICT (id) DO NOTHING`,
    [
      '91000000-0000-4000-8000-000000000001',
      DEMO_COMPLETED_BOOKING_ID,
      JSON.stringify([
        {
          id: 'stroke-demo-1',
          tool: 'text',
          color: '#1d4ed8',
          width: 2,
          x: 40,
          y: 50,
          text: 'Projectile Motion: v_x = v0 cos(θ), v_y = v0 sin(θ) - gt',
          authorId: DEMO_USERS.teacherActive.id,
          createdAt: pastStart,
        },
        {
          id: 'stroke-demo-2',
          tool: 'pen',
          color: '#0f172a',
          width: 3,
          points: [
            { x: 60, y: 200, pressure: 0.6 },
            { x: 140, y: 120, pressure: 0.7 },
            { x: 240, y: 100, pressure: 0.8 },
            { x: 340, y: 140, pressure: 0.7 },
            { x: 420, y: 200, pressure: 0.5 },
          ],
          authorId: DEMO_USERS.teacherActive.id,
          createdAt: pastStart,
        },
      ]),
      DEMO_USERS.teacherActive.id,
    ]
  );

  await db.query(
    `INSERT INTO classroom_qa (id, booking_id, asked_by_user_id, question_text, answer_text, answered_by_user_id, is_resolved, timestamp_sec)
     VALUES ($1, $2, $3, 'Does mass affect projectile range in a vacuum?', 'No — both gravitational force and inertia scale linearly with mass, so m cancels out.', $4, TRUE, 185)
     ON CONFLICT (id) DO NOTHING`,
    [
      '92000000-0000-4000-8000-000000000001',
      DEMO_COMPLETED_BOOKING_ID,
      DEMO_USERS.student.id,
      DEMO_USERS.teacherActive.id,
    ]
  );

  await db.query(
    `INSERT INTO personal_notes (id, booking_id, owner_user_id, note_type, title, content_text, timestamp_sec)
     VALUES ($1, $2, $3, 'TYPED', 'Projectile Formula Reminder', 'Remember: resolve x and y independently! Max height occurs when v_y = 0.', 130)
     ON CONFLICT (id) DO NOTHING`,
    [
      '93000000-0000-4000-8000-000000000001',
      DEMO_COMPLETED_BOOKING_ID,
      DEMO_USERS.student.id,
    ]
  );

  // 11. Seed one sample teacher application in SCREENING for Staff portal demo
  await db.query(
    `INSERT INTO teacher_applications (
       id, status_token, applicant_email, full_name, phone, country, city, iana_time_zone,
       subjects_json, grade_levels_json, curricula_json, languages_json, qualifications,
       years_experience, teaching_approach, expected_rate_minor_per_hour, currency,
       preferred_schedule, references_json, stage, owner_user_id, submitted_at
     ) VALUES (
       '95000000-0000-4000-8000-000000000001',
       'demo-applicant-status-token',
       'applicant.sophia@lumina.test',
       'Sophia Al-Mansoor',
       '+1-416-555-0199',
       'Canada',
       'Toronto',
       'America/Toronto',
       '["Chemistry","Mathematics"]'::jsonb,
       '["Grade 11-12"]'::jsonb,
       '["IB Diploma","Ontario OSSD"]'::jsonb,
       '["English","French"]'::jsonb,
       'M.Sc. Organic Chemistry (McGill University), 7 years tutoring experience',
       7,
       'Inquiry-based lessons using real lab data and exam-style past paper drills.',
       3600, 'USD',
       'Mon/Wed/Thu 17:00-21:00 America/Toronto',
       '[{"name":"Dr. Samuel Roy","relationship":"Department Chair","contact":"s.roy@example.edu"}]'::jsonb,
       'SCREENING',
       $1,
       NOW() - INTERVAL '2 days'
     ) ON CONFLICT (id) DO NOTHING`,
    [DEMO_USERS.ops.id]
  );

  // 12. Seed default required versioned training modules for Selected Teachers
  const defaultModules = [
    {
      id: '96000000-0000-4000-8000-000000000001',
      code: 'MOD-SAFEGUARDING-101',
      version: 1,
      title: 'Child Safeguarding, Recording Consent & Privacy',
      description: 'Mandatory safeguarding, consent-governed recording, and student privacy rules.',
      moduleType: 'QUIZ',
      passingScore: 80,
    },
    {
      id: '96000000-0000-4000-8000-000000000002',
      code: 'MOD-CLASSROOM-TOOLS-102',
      version: 1,
      title: 'VALK Digital Classroom, Whiteboard Handover & Presentations',
      description: 'Hands-on mastery of multi-board whiteboards, slide/doc presentation, and homework review.',
      moduleType: 'COURSE',
      passingScore: 80,
    },
    {
      id: '96000000-0000-4000-8000-000000000003',
      code: 'MOD-MOCK-LESSON-103',
      version: 1,
      title: 'Practical Mock Lesson & Readiness Sign-Off',
      description: 'Deliver a 15-minute mock lesson in the Practice Classroom for training coordinator sign-off.',
      moduleType: 'MOCK_LESSON',
      passingScore: 80,
    },
  ];
  for (const mod of defaultModules) {
    await db.query(
      `INSERT INTO training_modules (id, code, version, title, description, module_type, passing_score, is_required, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, TRUE, $8)
       ON CONFLICT (code, version) DO NOTHING`,
      [mod.id, mod.code, mod.version, mod.title, mod.description, mod.moduleType, mod.passingScore, DEMO_USERS.trainingCoordinator.id]
    );
  }

  // Ensure seeded active teachers have phone numbers for sandbox SMS/Voice reminder testing
  await db.query(
    `UPDATE users SET phone_number = COALESCE(phone_number, '+919876543210'), teacher_lifecycle_status = 'ACTIVE' WHERE id = $1`,
    [DEMO_USERS.teacherActive.id]
  );
  await db.query(
    `UPDATE users SET phone_number = COALESCE(phone_number, '+14165550102'), teacher_lifecycle_status = 'ACTIVE' WHERE id = $1`,
    [DEMO_USERS.teacherActive2.id]
  );
}

// Run when executed directly via `npm run db:seed`
const isDirect = process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js');
if (isDirect) {
  createDbClient({ pgliteDataDir: process.env.PGLITE_DATA_DIR ?? '.local-data/pglite' })
    .then(async (db) => {
      try {
        await seedDatabase(db);
        console.log('Seeded database with role-based demo accounts, packages, and sample session.');
      } finally {
        await db.close();
      }
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
