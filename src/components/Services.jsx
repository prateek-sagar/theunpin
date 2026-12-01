const services = [
  {
    number: "01",
    title: "CI/CD Pipelines",
    description:
      "Continuous integration and delivery pipelines — from straightforward automation to AI-assisted review, testing, and release workflows.",
  },
  {
    number: "02",
    title: "RAG Pipeline Build & Deploy",
    description:
      "End-to-end retrieval-augmented generation: ingestion, embeddings, vector search, and deployment of grounded AI answers over your own data.",
    href: "#calculator",
    linkLabel: "Estimate this stack",
  },
  {
    number: "03",
    title: "AI-Integrated Software & APIs",
    description:
      "Custom software and APIs with AI built in — assistants, automation, and intelligent workflows integrated into your existing systems.",
  },
  {
    number: "04",
    title: "Kubernetes & Docker Automation",
    description:
      "Containerization, orchestration, and automated deployment of workloads across Kubernetes and Docker environments.",
  },
];

export default function Services() {
  return (
    <section className="section section-white" id="services">
      <div className="container">
        <div className="section-head">
          <p className="eyebrow">Services</p>
          <h2>From pipeline to production.</h2>
          <p>
            Hands-on engagements that modernize how you build, ship, and run software — with AI
            applied where it earns its place.
          </p>
        </div>

        <ul className="service-list">
          {services.map((service) => (
            <li className="service-row" key={service.number}>
              <span className="service-number" aria-hidden="true">
                {service.number}
              </span>
              <div className="service-body">
                <h3 className="service-title">{service.title}</h3>
                <p className="service-text">{service.description}</p>
              </div>
              <a className="text-link" href={service.href ?? "#contact"}>
                {service.linkLabel ?? "Discuss this"}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
