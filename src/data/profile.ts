// Single source of truth for the portfolio content.
// The website sections (Hero, About, Skills, Projects, Experience, Contact, footer)
// AND the chatbot read from this file, so updating it updates both.
// Public information only: everything here is shown on the site and sent to the LLM.

export const person = {
	name: "Kalpesh M",
	role: "Trainee Software Engineer",
	tagline: "Data Science & AI Enthusiast",
	intro:
		"I build backend systems and serverless APIs with Python, Flask, PostgreSQL and AWS, and I'm growing into AI engineering: LLM agents, RAG and production AI deployments.",
	// Shown as the "Now:" line in the hero. Update it when your focus changes.
	now: "FDE course · building an AI agent for my learning logs",
	resumeUrl: "/Kalpesh-M-Resume.pdf",
	footerDescription:
		"Building practical software, backend systems, AI-powered applications and data-driven solutions.",
};

export const contact = {
	email: "kalpeshm2203@gmail.com",
	linkedin: "https://www.linkedin.com/in/kalpeshm22/",
	github: "https://github.com/KALPESHM7",
};

export const about = [
	"I'm a Trainee Software Engineer who enjoys building practical software and learning how real-world applications work.",
	"My current focus is backend development, REST APIs, databases and Python-based technologies. I enjoy taking an idea, turning it into a working application and continuously improving the way I build software.",
	"Alongside software engineering, I have a strong interest in Artificial Intelligence, Machine Learning and data-driven applications. I'm continuously exploring new technologies and building projects to strengthen my practical skills.",
];

// Skills used at work and in projects.
export const skillCategories = [
	{ title: "Backend Development", skills: ["Python", "Flask", "FastAPI", "REST APIs", "SQL"] },
	{ title: "Databases", skills: ["PostgreSQL", "PL/pgSQL", "MySQL", "SQLAlchemy", "Alembic"] },
	{
		title: "Cloud & Serverless (AWS)",
		skills: [
			"AWS Lambda",
			"API Gateway",
			"S3",
			"SES",
			"EventBridge",
			"Serverless Framework",
			"Firebase Cloud Messaging",
		],
	},
	{ title: "Security", skills: ["JWT Authentication", "RSA Encryption", "AES-GCM Encryption"] },
	{ title: "Data & Quality", skills: ["pandas", "pytest", "SonarQube"] },
	{ title: "Tools", skills: ["Git", "GitHub", "Docker", "Postman", "VS Code"] },
];

// Skills from the Forward Deployed Engineering (FDE) course, in progress.
// Move a skill up into skillCategories once it is used in a real project.
export const learning = {
	title: "Currently Learning: AI Engineering & Forward Deployed Engineering",
	groups: [
		{
			label: "Concepts",
			skills: [
				"LLM Agents & Tool Use",
				"Context Engineering",
				"Agentic RAG & Memory",
				"MCP",
				"Evals & Observability",
				"Human in the Loop",
				"Guardrails & Governance",
			],
		},
		{
			label: "Technologies",
			skills: [
				"OpenAI SDK",
				"OpenRouter",
				"LangChain",
				"LangGraph",
				"Claude Agent SDK",
				"Langfuse",
				"Qdrant",
				"Supabase",
				"AWS AgentCore",
			],
		},
	],
};

export interface Project {
	title: string;
	description: string;
	technologies: string[];
	githubUrl?: string;
	demoUrl?: string;
	status: string;
}

export const projects: Project[] = [
	{
		title: "To-Do List Application",
		description:
			"A full-stack To-Do List application built with FastAPI, PostgreSQL and Docker. The application includes authentication, task management, database integration and a structured backend architecture.",
		technologies: ["Python", "FastAPI", "PostgreSQL", "SQLAlchemy", "Alembic", "Docker", "REST API"],
		githubUrl: "https://github.com/KALPESHM7/fastapi-todo-app",
		demoUrl: "https://fastapi-todo-app-67ce.onrender.com/",
		status: "Completed",
	},
];

export const experience = {
	role: "Trainee Software Engineer",
	company: "KNS Technology",
	period: "2026 – Present",
	description:
		"Building backend services and serverless APIs on AWS for production applications, with a focus on security, testing and code quality.",
	responsibilities: [
		"Building REST APIs in Python and Flask, with business logic in PostgreSQL (PL/pgSQL).",
		"Deploying serverless backends on AWS Lambda, API Gateway, S3 and EventBridge using the Serverless Framework.",
		"Securing APIs with JWT authentication and protecting data with RSA and AES-GCM encryption.",
		"Sending transactional emails with AWS SES and push notifications with Firebase Cloud Messaging.",
		"Processing data with pandas, writing tests with pytest and keeping code quality high with SonarQube.",
		"Testing and debugging APIs with Postman, and learning vulnerability assessment and penetration testing (VAPT).",
	],
};
